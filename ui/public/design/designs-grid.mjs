// ui/public/design/designs-grid.mjs — the designs list (the Chat home's Your designs, chat/home-features.mjs): the
// newest ten as tiles (a picture or the kind's icon, the name, one meta line), More designs under them adding ten more
// in place, and a Search designs field, placed by the caller, that looks through every design by its title and its
// kind; it shows only past ten designs. No designs: one line in place of the tiles. Loading and failure follow
// docs/design-system.md › Empty, loading, error: nothing for 300 ms, then one line; `Could not load designs` in red with
// `Nothing changed.` and Try again. Every string reaches the DOM through `textContent`. Nothing runs at load time: the
// window's timers are reached only through `win`.

import { KIND_ICONS, kindWord, tileMeta } from './library.mjs';

/** The designs shown at first, and how many more each More designs adds: two rows of five. */
export const PAGE = 10;
/** The line in place of the tiles when a good answer holds no design. */
const NO_DESIGNS = 'No designs yet. Pick a format above to start one.';

const LOADING_DELAY_MS = 300;
const REFETCH_MS = 200;
const LIST_URL = '/api/design';
/** The store's OPEN_BUILD_STATUSES (store.mjs): its frame moves the tile in place. */
const OPEN_BUILD = Object.freeze(['planning', 'building', 'integrating', 'paused']);
/** A design-build frame that ends a round: the list comes again (cost, time, picture). */
const ROUND_ENDS = Object.freeze(['done', 'stopped', 'error', 'interrupted']);

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A tile's title: the design's own, else `Untitled design`. */
const titleOf = (row) => (isObject(row) && typeof row.title === 'string' && row.title ? row.title : 'Untitled design');

let gridSeq = 0;   // ids for the grids on one page (the button's aria-controls)

/**
 * Rows whose title and kind word hold every whitespace-separated word of `query`, ignoring case. A blank query keeps
 * all. The query is plain text: matched with `includes`, never as a pattern.
 * @param {object[]} rows
 * @param {string} query
 * @returns {object[]}
 */
export function filterDesigns(rows, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows.slice();
  return rows.filter((row) => {
    const hay = `${titleOf(row)} ${kindWord(isObject(row) ? row.kind : null)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * What the grid draws and whether More designs shows. A non-blank query: every match, no button. Else the first
 * `count` rows, and the button while there are more.
 * @param {object[]} rows
 * @param {{query?: string, count?: number}} [opts]
 * @returns {{list: object[], more: boolean}}
 */
export function shownDesigns(rows, { query = '', count = PAGE } = {}) {
  if (String(query ?? '').trim()) return { list: filterDesigns(rows, query), more: false };
  return { list: rows.slice(0, count), more: rows.length > count };
}

/**
 * The designs block: `div.dz-designs > .dz-lib-body > .dz-grid + .dz-lib-foot`, one `a.dz-tile` per shown design,
 * the no-match (or no-designs) line after the grid, then the loading or failure line after the body. `find` is the
 * Search designs field: the caller places it; the grid hides it while there are no more than PAGE designs (and clears
 * its query when it hides it). `open()` loads the list (again, keeping how many show) and resolves once it is painted.
 * `reset()` goes back to the first ten with no query, painted at once. A tile click with no modifier key opens its
 * design through `navigate('#design/<id>')`. `pushFrame(f)` takes the C-5 frames: a thumbnail or an open build's
 * status changes its row (and its tile, when it is drawn) in place, and a round's end or a restore loads the list once
 * more. `destroy()` removes the block and the field.
 * @param {{doc: Document, win: Window, fetch: Function, navigate: (hash: string) => void, now?: () => number}} deps
 * @returns {{el: HTMLElement, find: HTMLInputElement, open: () => Promise<void>, reset: () => void,
 *   pushFrame: (f: object) => void, destroy: () => void}}
 */
export function createDesignsGrid({ doc, win, fetch: fetchFn, navigate, now = () => Date.now() }) {
  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // The body stays hidden until the first good answer.
  const el = make('div', 'dz-designs');
  const body = make('div', 'dz-lib-body');
  const find = make('input', 'input dz-find');
  find.type = 'search';
  find.placeholder = 'Search designs';
  find.setAttribute('aria-label', 'Search designs');
  find.hidden = true;
  const grid = make('div', 'dz-grid');
  grid.id = `dz-grid-${++gridSeq}`;
  const none = make('p', 'empty-line dz-find-none');   // while a query matches nothing, or there are no designs
  const foot = make('div', 'dz-lib-foot');
  const button = make('button', 'btn btn-sm', 'More designs');
  button.type = 'button';
  button.setAttribute('data-dz-more-designs', '');
  button.setAttribute('aria-controls', grid.id);
  foot.append(button);
  body.append(grid, foot);
  body.hidden = true;
  el.append(body);

  let destroyed = false;
  let seq = 0;
  let loadingTimer = null;
  let refetchTimer = null;
  let loadLine = null;     // p.dz-lib-load, while a load is out past 300 ms
  let errLine = null;      // p.dz-lib-err, after a failed load until the next answer
  let rows = [];           // every design, newest first; a frame changes them in place
  let painted = null;      // JSON of `rows`, frames' changes in it: an answer that equals it paints nothing
  let count = PAGE;        // how many show without a query: More designs adds PAGE, reset() goes back
  const tiles = new Map(); // design id -> { row, thumb, meta }, for the shown rows only

  function noPicture(kind) {
    const icon = make('span', 'dz-thumb-none');
    icon.innerHTML = Object.hasOwn(KIND_ICONS, kind) ? KIND_ICONS[kind] : KIND_ICONS.web;
    return icon;
  }

  /** The tile's picture, or the kind's icon when there is none or it does not load. */
  function paintThumb(span, row) {
    if (typeof row.thumb !== 'string' || !row.thumb) {
      span.replaceChildren(noPicture(row.kind));
      return;
    }
    const img = make('img');
    img.setAttribute('alt', '');
    img.setAttribute('loading', 'lazy');
    img.addEventListener('error', () => {
      if (img.parentNode === span) span.replaceChildren(noPicture(row.kind));
    });
    img.setAttribute('src', row.thumb);
    span.replaceChildren(img);
  }

  function tileFor(row) {
    const href = `#design/${encodeURIComponent(row.id)}`;
    const tile = make('a', 'dz-tile');
    tile.setAttribute('href', href);
    const thumb = make('span', 'dz-thumb');
    const meta = make('span', 'dz-tile-m', tileMeta(row, now()));
    tile.append(thumb, make('span', 'dz-tile-t', titleOf(row)), meta);
    paintThumb(thumb, row);
    tile.addEventListener('click', (e) => {
      // A modifier or another button keeps the browser's own behaviour (a new tab, a new window).
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate?.(href);
    });
    tiles.set(row.id, { row, thumb, meta });
    return tile;
  }

  /** The field, the tiles, the line after them and the button, for the rows, the query and the count as they are now.
   *  A button that goes while it holds the focus hands it to the tile at `focusTo` (the first one a More designs click
   *  added), else to the last tile: never to <body>. */
  function paint(focusTo = null) {
    const answered = painted !== null;   // only paintList sets it: nothing shows before the first good answer
    const few = rows.length <= PAGE;
    if (few) find.value = '';           // a hidden field never filters
    find.hidden = few;
    const query = find.value.trim();
    const { list, more } = shownDesigns(rows, { query, count });
    const hadFocus = doc.activeElement === button;
    tiles.clear();
    grid.replaceChildren(...list.map(tileFor));
    body.hidden = !answered;
    const line = query && !list.length ? `No designs match “${query}”.` : answered && !rows.length ? NO_DESIGNS : '';
    if (line) {
      none.textContent = line;
      if (none.previousElementSibling !== grid) grid.after(none);
    } else {
      none.remove();
    }
    foot.hidden = !more;
    if (!more && (hadFocus || focusTo !== null)) ((focusTo !== null && grid.children[focusTo]) || grid.lastElementChild)?.focus();
  }

  function paintList(list) {
    const next = list.filter((d) => isObject(d) && typeof d.id === 'string' && d.id);
    const json = JSON.stringify(next);
    if (json === painted) return;
    rows = next;
    painted = json;
    paint();
  }

  /** A frame's change to one design, drawn or not; its tile, when drawn, changes in place. The JSON follows, so an
   *  answer equal to it paints nothing. */
  function patchRow(designId, patch) {
    const row = rows.find((r) => r.id === designId);
    if (!row) return;
    Object.assign(row, patch);
    painted = JSON.stringify(rows);
    const t = tiles.get(designId);
    if (!t) return;
    if ('status' in patch) t.meta.textContent = tileMeta(row, now());
    if ('thumb' in patch) paintThumb(t.thumb, row);
  }

  function showFailure() {
    const retry = make('button', 'btn btn-sm', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', () => { void load(); });
    const acts = make('span', 'el-acts');
    acts.append(retry);
    const line = make('p', 'empty-line is-err dz-lib-err');
    line.setAttribute('role', 'alert');
    line.append(make('span', 'el-t', 'Could not load designs'), make('span', null, 'Nothing changed.'), acts);
    errLine?.remove();
    errLine = line;
    el.append(line);
  }

  function showLoading() {
    loadingTimer = null;
    errLine?.remove();
    errLine = null;
    loadLine = make('p', 'empty-line dz-lib-load', 'Loading designs…');
    loadLine.setAttribute('aria-busy', 'true');
    el.append(loadLine);
  }

  function endLoading() {
    if (loadingTimer !== null) win.clearTimeout(loadingTimer);
    loadingTimer = null;
    loadLine?.remove();
    loadLine = null;
  }

  async function load() {
    if (destroyed) return;
    const my = ++seq;
    // One line for every load that is out: a newer load keeps the line or the timer an older one started.
    if (!loadLine && loadingTimer === null) loadingTimer = win.setTimeout(showLoading, LOADING_DELAY_MS);
    let list = null;
    try {
      const res = await fetchFn(LIST_URL);
      list = res.ok ? await res.json() : null;
    } catch {
      list = null;
    }
    if (destroyed || my !== seq) return;
    endLoading();
    if (Array.isArray(list)) {
      errLine?.remove();
      errLine = null;
      paintList(list);
    } else {
      showFailure();
    }
  }

  /** One load for any number of round ends and restores within 200 ms; none once the list is hidden (closed, another
   *  tab, a page off screen): showing it again loads it anyway. */
  function refetchSoon() {
    if (refetchTimer !== null) return;
    refetchTimer = win.setTimeout(() => {
      refetchTimer = null;
      if (!el.closest('.hidden, [hidden]')) void load();
    }, REFETCH_MS);
  }

  find.addEventListener('input', () => paint());
  find.addEventListener('keydown', (e) => {
    // Something before the search took this Escape (a composer popover, an open flyout): one Escape closes one thing.
    // An empty search leaves Escape to the page, and an IME keeps its own (mid-composition, or WebKit's committing
    // keydown: keyCode 229).
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || e.defaultPrevented || find.value === '') return;
    find.value = '';
    paint();
    e.preventDefault();
  });
  button.addEventListener('click', () => {
    // The tiles shown before the click: the first one it adds sits at that index.
    const from = grid.children.length;
    count += PAGE;
    paint(from);
  });
  paint();

  return {
    el,
    find,
    open: () => load(),
    /** The first ten again, with no query, painted at once (an equal answer later paints nothing). */
    reset() {
      if (destroyed) return;
      count = PAGE;
      find.value = '';
      paint();
    },
    pushFrame(f) {
      if (destroyed || !isObject(f)) return;
      if (f.type === 'design-build') {
        if (OPEN_BUILD.includes(f.status)) patchRow(f.designId, { status: f.status });
        else if (ROUND_ENDS.includes(f.status)) refetchSoon();
      } else if (f.type === 'design-thumb') {
        if (typeof f.thumb === 'string' || f.thumb === null) patchRow(f.designId, { thumb: f.thumb });
      } else if (f.type === 'design-restored') {
        refetchSoon();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      endLoading();
      if (refetchTimer !== null) win.clearTimeout(refetchTimer);
      refetchTimer = null;
      tiles.clear();
      el.remove();
      find.remove();
    },
  };
}
