// ui/public/agent-icon-picker.mjs — the Agents form's icon picker (agent-icon plan §4.5): a live preview, a searchable
// gallery (a "Default icon" tile that clears the choice, the built-in agents' icons, a general set, the shared custom
// icons), "Upload image" and "Paste markup". Plain DOM, no framework: text goes in through textContent, only vetted SVG fragments through
// innerHTML, and an image only ever as an <img> whose `src` passed `isIconImageUrl` — never as markup, never filtered
// or recoloured. The picker owns three snapshot-visible hidden inputs (.agent-f-icon, .agent-f-iconimage,
// .agent-f-iconstaged); every other control carries `aip-transient` so the form's unsaved-changes snapshot skips it.
import { agentIconOf } from './graph/view.mjs';
import { icon } from './icons.mjs';
import {
  ICON_IMAGE_EDGE, ICON_IMAGE_MAX_BYTES, ICON_SOURCE_MAX_BYTES, checkIconFile, checkIconName, checkPastedMarkup, fileNameToIconName, imageDataUrl, isIconImageUrl,
} from '../../src/shared/graph/agent-icon.mjs';
import { buildGallery, filterGallery } from '../../src/shared/graph/icon-gallery.mjs';

const ICONS_URL = '/api/agent-icons';
const SVG_NS = 'http://www.w3.org/2000/svg';
const PINNED_ID = 'current';
const MSG_SOURCE_TOO_BIG = 'That file is larger than 5 MB. Choose a smaller image.';
const MSG_UNREADABLE_FILE = 'That file could not be read as an image.';
const MSG_LOAD_FAILED = 'Custom icons could not be loaded.';
const MSG_DUPLICATE = 'That icon is already in the gallery.';
const MSG_ADD_FAILED = 'The icon could not be added.';
const MSG_REMOVE_FAILED = 'The icon could not be removed.';

const trim = (v) => (typeof v === 'string' ? v.trim() : '');
const UNKNOWN_NAME = 'Custom icon';
/** One key per picture, so a selection finds the name its gallery entry had. */
const pictureKey = (v) => (v.image !== undefined ? `img:${v.image}` : v.iconImage ? `img:${v.iconImage}` : `svg:${trim(v.svg !== undefined ? v.svg : v.icon)}`);

/** Redraws PNG bytes to fit `edge`×`edge` (aspect kept, never enlarged) and returns the new PNG's bytes. */
async function shrinkPng(win, bytes, edge) {
  const bitmap = await win.createImageBitmap(new win.Blob([bytes], { type: 'image/png' }));
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = win.document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no blob'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** A gallery entry as the picker holds it: the store's `{kind:'glyph'|'image', svg|dataUrl}` becomes `{svg|image}`. */
function normaliseCustom(e) {
  const out = { id: e.id, name: e.name };
  if (typeof e.svg === 'string') out.svg = e.svg;
  const image = e.image !== undefined ? e.image : e.dataUrl;
  if (typeof image === 'string') out.image = image;
  if (e.usedBy !== undefined) out.usedBy = e.usedBy;
  return out;
}

function selectionOf(entry) {
  return entry.image !== undefined ? { icon: '', iconImage: entry.image } : { icon: entry.svg || '', iconImage: '' };
}

export function createAgentIconPicker({
  doc, value = {}, getColor, agents = [], fetchImpl = (...a) => globalThis.fetch(...a), confirm, onChange, shrink,
} = {}) {
  const win = doc.defaultView;
  const shrinkImage = shrink || ((bytes, edge) => shrinkPng(win, bytes, edge));   // a seam: jsdom has no canvas
  const askConfirm = confirm || (async ({ message }) => win.confirm(message));
  let sel = { icon: typeof value.icon === 'string' ? value.icon : '', iconImage: typeof value.iconImage === 'string' ? value.iconImage : '' };
  let selectedId = null;
  let custom = [];
  const seenNames = new Map();  // an icon's gallery name, kept once its entry leaves the gallery (removed meanwhile)
  let query = '';
  let color = trim(typeof getColor === 'function' ? getColor() : '') || 'amber';
  let draft = null;           // null | { kind:'glyph', svg } | { kind:'image', fileName, mime, dataUrl } | { kind:'broken' }
  let busy = false;
  let loadToken = 0;
  let readToken = 0;          // bumped by every action that supersedes a pending file read
  let destroyed = false;
  const readers = new Set();
  const listeners = [];

  // ── tiny DOM helpers ───────────────────────────────────────────────────────
  const h = (tag, cls, txt) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const on = (target, type, fn, capture = false) => {
    target.addEventListener(type, fn, capture);
    listeners.push(() => target.removeEventListener(type, fn, capture));
  };
  const button = (cls, label) => {
    const b = h('button', `btn btn-sm ${cls}`, label);
    b.type = 'button';
    return b;
  };
  const hiddenInput = (cls) => {
    const i = h('input', cls);
    i.type = 'hidden';
    return i;
  };
  const glyphSvg = (body) => {
    const s = doc.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = body;                                  // agentIconOf output: sanitised, or the shipped placeholder
    return s;
  };

  /** The tile for what `agentIconOf` says to draw: a tinted glyph, or an untinted <img> fitted inside. */
  function pictureTile(pic) {
    if (pic.kind === 'image') {
      const t = h('span', 'wfl-ic is-img');
      const img = doc.createElement('img');             // never markup: the URL passed isIconImageUrl
      img.src = pic.src;
      img.alt = '';
      t.appendChild(img);
      return t;
    }
    const t = h('span', `wfl-ic h-${color}`);
    t.dataset.glyph = '1';
    t.appendChild(glyphSvg(pic.svg));
    return t;
  }
  /** Built-in and general fragments ship with the app; a custom or legacy one is vetted by agentIconOf. */
  const picOf = (entry, trusted) => agentIconOf({
    icon: entry.svg || '', iconImage: entry.image || '', origin: trusted ? 'builtin' : 'user',
  });

  // ── layout ─────────────────────────────────────────────────────────────────
  const root = h('div', 'aip-root');
  const iconInput = hiddenInput('agent-f-icon');
  const imageInput = hiddenInput('agent-f-iconimage');
  const stagedInput = hiddenInput('agent-f-iconstaged');

  // The preview is the trigger: the gallery and its controls stay in a popover until it is clicked.
  const previewBox = h('button', 'aip-preview aip-transient');
  previewBox.type = 'button';
  previewBox.setAttribute('aria-haspopup', 'true');
  previewBox.setAttribute('aria-expanded', 'false');
  previewBox.title = 'Choose an icon';
  const previewTile = h('span', 'aip-preview-tile');
  const previewName = h('span', 'aip-preview-name');
  previewBox.append(previewTile, previewName, icon(doc, 'chevron-down', 12));
  const head = h('div', 'aip-head');
  head.append(previewBox);

  const searchWrap = h('label', 'aip-search aip-transient');
  const searchInput = h('input', 'aip-search-input input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search icons';
  searchInput.setAttribute('aria-label', 'Search icons');   // the placeholder says it; no visible label
  searchWrap.append(searchInput);

  const gallery = h('div', 'aip-gallery');
  gallery.setAttribute('role', 'group');
  gallery.setAttribute('aria-label', 'Icon gallery');

  const fileInput = h('input', 'aip-file aip-transient');
  fileInput.type = 'file';
  fileInput.accept = 'image/png,image/svg+xml,.png,.svg';
  fileInput.hidden = true;
  const uploadBtn = button('aip-upload', 'Upload image');
  const pasteBtn = button('aip-paste-toggle', 'Paste markup');
  pasteBtn.setAttribute('aria-expanded', 'false');
  const actions = h('div', 'aip-actions');
  actions.append(uploadBtn, pasteBtn, fileInput);

  const pasteWrap = h('div', 'aip-paste-wrap aip-transient');
  pasteWrap.hidden = true;
  const pasteArea = h('textarea', 'aip-paste textarea');
  pasteArea.rows = 4;
  pasteArea.placeholder = '<svg viewBox="0 0 24 24">…</svg>';
  pasteArea.setAttribute('aria-label', 'SVG markup');
  pasteWrap.appendChild(pasteArea);

  const stage = h('div', 'aip-stage aip-transient');
  stage.hidden = true;
  const nameInput = h('input', 'aip-stage-name input');
  nameInput.type = 'text';
  nameInput.maxLength = 40;
  nameInput.placeholder = 'Name this icon';
  nameInput.setAttribute('aria-label', 'Icon name');
  const addBtn = button('btn-primary aip-add', 'Add to gallery');
  const cancelBtn = button('aip-cancel', 'Cancel');
  const stageActions = h('div', 'aip-stage-actions');
  stageActions.append(cancelBtn, addBtn);                 // Cancel, then the primary, on the right
  stage.append(nameInput, stageActions);

  const statusLine = h('p', 'aip-status');
  statusLine.setAttribute('role', 'status');

  const panel = h('div', 'aip-panel');
  panel.hidden = true;
  panel.append(searchWrap, gallery, actions, pasteWrap, stage, statusLine);   // a message sits with the control it is about

  root.append(iconInput, imageInput, stagedInput, head, panel);

  // ── state → DOM ────────────────────────────────────────────────────────────
  /** Every message is a refusal or a failure (red), except the duplicate note. Cleared by the next action and on close. */
  const say = (msg) => {
    statusLine.textContent = msg || '';
    statusLine.classList.toggle('is-err', Boolean(msg) && msg !== MSG_DUPLICATE);
  };
  /** Clears the last action's message; a failed gallery load stays until a reload succeeds. */
  const unsay = () => { if (statusLine.textContent !== MSG_LOAD_FAILED) say(''); };
  const hasSelection = () => Boolean(sel.icon || sel.iconImage);
  const staged = () => draft && draft.kind !== 'broken';

  function allEntries() {
    return buildGallery({ agents, custom });
  }
  const matches = (entry) => (entry.image !== undefined
    ? Boolean(sel.iconImage) && sel.iconImage === entry.image
    : !sel.iconImage && Boolean(sel.icon) && trim(entry.svg) === trim(sel.icon));
  /** The one gallery entry that is "the" selection: the picked id while it still matches, else the first match. */
  function selectedEntry(entries) {
    const picked = entries.find((e) => e.id === selectedId);
    return picked && matches(picked) ? picked : entries.find(matches) || null;
  }

  function selectionName() {
    return seenNames.get(pictureKey(sel)) || UNKNOWN_NAME;
  }

  function renderPreview(entries) {
    previewTile.textContent = '';
    let pic;
    let name;
    if (draft) {
      pic = draft.kind === 'image' ? agentIconOf({ iconImage: draft.dataUrl }) : agentIconOf({ icon: draft.kind === 'glyph' ? draft.svg : '', origin: 'builtin' });
      name = trim(nameInput.value) || (draft.kind === 'broken' ? '' : 'New icon');
    } else if (hasSelection()) {
      const entry = selectedEntry(entries);
      pic = entry ? picOf(entry, entry.kind !== 'custom') : agentIconOf({ icon: sel.icon, iconImage: sel.iconImage });
      name = entry ? entry.name : selectionName();
    } else {
      pic = agentIconOf({});
      name = 'Default icon';                             // the placeholder every surface draws for an unset icon
    }
    previewTile.appendChild(pictureTile(pic));
    previewName.textContent = name;
  }

  function galleryCell(entry, pressed) {
    const cell = h('div', 'aip-cell');
    const b = h('button', 'aip-tile');
    b.type = 'button';
    b.dataset.iconId = entry.id;
    b.title = entry.name;
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    b.appendChild(pictureTile(picOf(entry, entry.kind !== 'custom')));
    cell.appendChild(b);
    if (entry.removable) {
      const x = h('button', 'aip-tile-x');
      x.appendChild(icon(doc, 'x', 10));
      x.type = 'button';
      x.dataset.removeId = entry.id;
      x.setAttribute('aria-label', `Remove ${entry.name} from the gallery`);
      cell.appendChild(x);
    }
    return cell;
  }

  function renderGallery(entries) {
    gallery.textContent = '';
    if (!trim(query)) {                                  // the placeholder: picking it clears the stored icon
      const cell = h('div', 'aip-cell');
      const b = h('button', 'aip-tile aip-default');
      b.type = 'button';
      b.dataset.default = '1';
      b.title = 'Default icon';
      b.setAttribute('aria-pressed', hasSelection() ? 'false' : 'true');
      b.appendChild(pictureTile(agentIconOf({})));
      cell.appendChild(b);
      gallery.appendChild(cell);
    }
    const current = selectedEntry(entries);
    if (hasSelection() && !current) {
      const pinned = h('div', 'aip-cell');
      const b = h('button', 'aip-tile');
      b.type = 'button';
      b.dataset.iconId = PINNED_ID;
      b.title = selectionName();
      b.setAttribute('aria-pressed', 'true');
      b.appendChild(pictureTile(agentIconOf({ icon: sel.icon, iconImage: sel.iconImage })));
      pinned.appendChild(b);
      gallery.appendChild(pinned);
    }
    const shown = filterGallery(entries, query);
    for (const entry of shown) gallery.appendChild(galleryCell(entry, current !== null && entry.id === current.id));
    if (!shown.length) {
      const empty = h('div', 'aip-empty');
      empty.append(h('span', '', `No icons found for "${trim(query)}".`));
      const clear = button('aip-clear', 'Clear search');
      empty.appendChild(clear);
      gallery.appendChild(empty);
    }
  }

  function render() {
    const entries = allEntries();
    iconInput.value = sel.icon;
    imageInput.value = sel.iconImage;
    stagedInput.value = staged() ? '1' : '';
    stage.hidden = !staged();
    if (staged()) setOpen(true);                         // a staged icon keeps its Add/Cancel in view
    renderPreview(entries);
    renderGallery(entries);
  }

  function notify() {
    if (typeof onChange === 'function') onChange(read());
  }
  function read() {
    return { icon: sel.icon, iconImage: sel.iconImage };
  }

  function clearStaging() {
    readToken++;
    draft = null;
    nameInput.value = '';
    pasteArea.value = '';
    pasteWrap.hidden = true;
    pasteBtn.setAttribute('aria-expanded', 'false');
  }

  function choose(entry, { keepOpen = false } = {}) {
    clearStaging();
    sel = selectionOf(entry);
    selectedId = entry.id;
    say('');
    render();
    if (!keepOpen) setOpen(false);
    notify();
  }

  function setOpen(open) {
    if (!open && staged()) return;                       // only Add or Cancel leaves a staged icon
    if (open === panel.hidden) unsay();                  // opening or closing starts without the last message
    panel.hidden = !open;
    previewBox.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function clearChoice() {
    clearStaging();
    sel = { icon: '', iconImage: '' };
    selectedId = null;
    say('');
    render();
    setOpen(false);
    notify();
  }

  // ── the shared gallery ─────────────────────────────────────────────────────
  async function reload() {
    const token = ++loadToken;
    let list = null;
    try {
      const res = await fetchImpl(ICONS_URL);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.icons)) list = data.icons.filter((e) => e && typeof e.id === 'string').map(normaliseCustom);
      }
    } catch {
      list = null;
    }
    if (destroyed || token !== loadToken) return;
    if (list) {
      custom = list;
      for (const e of list) seenNames.set(pictureKey(e), e.name);
      if (statusLine.textContent === MSG_LOAD_FAILED) say('');
    } else {
      custom = [];
      say(MSG_LOAD_FAILED);
    }
    render();
  }

  async function failureText(res, fallback) {
    try {
      const body = await res.json();
      return trim(body && body.error) || fallback;
    } catch {
      return fallback;
    }
  }

  async function addToGallery() {
    if (busy || !staged()) return;
    const named = checkIconName(nameInput.value);
    if (!named.ok) { say(named.message); return; }
    const body = draft.kind === 'glyph'
      ? { name: named.name, markup: draft.svg }
      : { name: named.name, fileName: draft.fileName, mime: draft.mime, dataBase64: draft.dataUrl.slice(draft.dataUrl.indexOf(',') + 1) };
    const sent = draft;                                  // a Cancel, paste or pick meanwhile makes this stale
    const sentRead = readToken;
    const current = () => draft === sent && readToken === sentRead;
    busy = true;
    addBtn.disabled = true;
    try {
      const res = await fetchImpl(ICONS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        const msg = await failureText(res, MSG_ADD_FAILED);
        if (!destroyed && current()) say(msg);
        return;
      }
      const data = await res.json();
      if (destroyed) return;
      const raw = data && data.icon;
      if (!raw || typeof raw.id !== 'string') { if (current()) say(MSG_ADD_FAILED); return; }
      if (current()) {
        const entry = raw.kind === 'builtin' || raw.kind === 'general' ? { id: raw.id, name: raw.name, svg: raw.svg } : normaliseCustom(raw);
        choose(entry, { keepOpen: Boolean(data.duplicate) });   // a duplicate stays open: the note and the pressed tile show which
        if (data.duplicate) say(MSG_DUPLICATE);
      }
      await reload();
    } catch {
      if (!destroyed && current()) say(MSG_ADD_FAILED);
    } finally {
      busy = false;
      addBtn.disabled = false;
    }
  }

  async function removeCustom(entry) {
    const n = Number(entry.usedBy) || 0;
    const message = n > 0
      ? `${n} ${n === 1 ? 'agent still uses' : 'agents still use'} this icon; ${n === 1 ? 'it' : 'they'} will keep showing it.`
      : `Remove "${entry.name}" from the gallery?`;
    const ok = await askConfirm({ title: 'Remove icon from the gallery', message, danger: true, confirmLabel: 'Remove' });
    if (destroyed || !ok) return;
    try {
      const res = await fetchImpl(`${ICONS_URL}/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const msg = await failureText(res, MSG_REMOVE_FAILED);
        if (!destroyed) say(msg);
        return;
      }
    } catch {
      if (!destroyed) say(MSG_REMOVE_FAILED);
      return;
    }
    if (destroyed) return;
    say('');
    await reload();                                      // the form's own selection is left as it is
  }

  // ── upload and paste ───────────────────────────────────────────────────────
  function stageImage(file, bytes) {
    const checked = checkIconFile({ bytes });
    if (!checked.ok) { say(checked.message); return; }
    pasteArea.value = '';
    pasteWrap.hidden = true;
    pasteBtn.setAttribute('aria-expanded', 'false');
    draft = { kind: 'image', fileName: file.name, mime: checked.mime, dataUrl: imageDataUrl(checked.mime, bytes) };
    nameInput.value = fileNameToIconName(file.name);
    say('');
    render();
  }

  /** A PNG bigger than the tile needs is redrawn to ICON_IMAGE_EDGE first; an SVG is taken as it is (100 KB cap). The
   *  original is checked first, so an animated PNG or a renamed JPEG is refused before any redraw could hide it. */
  async function prepareImage(file, bytes, mine) {
    const original = checkIconFile({ bytes, maxBytes: ICON_SOURCE_MAX_BYTES });
    if (!original.ok) { say(original.message); return; }
    const big = original.mime === 'image/png'
      && (original.width > ICON_IMAGE_EDGE || original.height > ICON_IMAGE_EDGE || bytes.length > ICON_IMAGE_MAX_BYTES);
    if (big) {
      let small = null;
      try { small = await shrinkImage(bytes, ICON_IMAGE_EDGE); } catch { small = null; }
      if (destroyed || mine !== readToken) return;
      if (!small) { say(MSG_UNREADABLE_FILE); return; }
      bytes = small;
    }
    stageImage(file, bytes);                             // re-checks against the stored cap
  }

  function onFileChosen() {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try { fileInput.value = ''; } catch { /* a file input can only be reset to '' */ }
    const mine = ++readToken;                            // every pick, even a refused one, supersedes an older read
    if (file.size > ICON_SOURCE_MAX_BYTES) { say(MSG_SOURCE_TOO_BIG); return; }
    const reader = new win.FileReader();
    readers.add(reader);
    reader.onload = () => {
      readers.delete(reader);
      if (destroyed || mine !== readToken) return;
      prepareImage(file, new Uint8Array(reader.result), mine);
    };
    reader.onerror = () => {
      readers.delete(reader);
      if (!destroyed && mine === readToken) say(MSG_UNREADABLE_FILE);
    };
    reader.readAsArrayBuffer(file);
  }

  function onPaste() {
    readToken++;
    const markup = pasteArea.value;
    if (!markup.trim()) {
      draft = null;
      say('');
      render();
      return;
    }
    const checked = checkPastedMarkup(markup);
    if (!checked.ok) {
      draft = { kind: 'broken' };
      say(checked.message);
    } else {
      if (!staged() || draft.kind === 'image') nameInput.value = '';
      draft = { kind: 'glyph', svg: checked.svg };
      say('');
    }
    render();
  }

  // ── events ─────────────────────────────────────────────────────────────────
  on(gallery, 'click', (ev) => {
    const target = ev.target && ev.target.closest ? ev.target : null;
    if (!target) return;
    const x = target.closest('[data-remove-id]');
    if (x) {
      const entry = custom.map((c) => ({ ...c, removable: true })).find((c) => c.id === x.dataset.removeId);
      if (entry) removeCustom(entry);
      return;
    }
    if (target.closest('.aip-clear')) {
      query = '';
      searchInput.value = '';
      render();
      return;
    }
    if (target.closest('[data-default]')) { clearChoice(); return; }
    const tile = target.closest('button[data-icon-id]');
    if (!tile || tile.dataset.iconId === PINNED_ID) return;
    const entry = allEntries().find((e) => e.id === tile.dataset.iconId);
    if (entry) choose(entry);
  });
  on(previewBox, 'click', () => {
    setOpen(panel.hidden);
    if (!panel.hidden) searchInput.focus();
  });
  // As the shared menu (workflows/menu.mjs): a capture-phase press, so an editor or the canvas stopping it cannot keep
  // the popover open, and focus leaving the picker (Tab) closes it too.
  const closeOutside = (ev) => { if (!panel.hidden && !root.contains(ev.target)) setOpen(false); };
  on(doc, 'pointerdown', closeOutside, true);
  on(doc, 'focusin', closeOutside);
  on(root, 'keydown', (ev) => {
    if (ev.key !== 'Escape' || panel.hidden || staged()) return;
    ev.stopPropagation();
    setOpen(false);
    previewBox.focus();
  });
  on(searchInput, 'input', () => { query = searchInput.value; renderGallery(allEntries()); });
  on(uploadBtn, 'click', () => { unsay(); fileInput.click(); });
  on(fileInput, 'change', onFileChosen);
  on(pasteBtn, 'click', () => {
    unsay();
    pasteWrap.hidden = !pasteWrap.hidden;
    pasteBtn.setAttribute('aria-expanded', pasteWrap.hidden ? 'false' : 'true');
    if (!pasteWrap.hidden) pasteArea.focus();
  });
  on(pasteArea, 'input', onPaste);
  on(nameInput, 'input', () => renderPreview(allEntries()));
  on(addBtn, 'click', addToGallery);
  on(cancelBtn, 'click', () => { clearStaging(); say(''); render(); });

  const picker = {
    el: root,
    read,
    setColor(c) {
      const next = trim(c);
      if (!next || next === color) return;
      color = next;
      for (const t of root.querySelectorAll('.wfl-ic[data-glyph]')) {
        t.className = `wfl-ic h-${color}`;
      }
    },
    reload,
    open() { setOpen(true); },
    destroy() {
      destroyed = true;
      for (const r of readers) { try { r.abort(); } catch { /* already done */ } }
      readers.clear();
      for (const off of listeners.splice(0)) off();
    },
  };
  root.__picker = picker;

  render();
  reload();
  return picker;
}
