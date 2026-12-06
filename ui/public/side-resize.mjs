// ui/public/side-resize.mjs — the left menu's resize handle: a focusable vertical separator on the right edge of
// aside.sidebar. The full menu is 180-400px (224px by default), kept per browser; a drag whose pointer goes under 140px
// folds the menu to its 60px icon rail as it crosses, and back out in the same drag unfolds it; from the rail a drag
// past 140px unfolds it and the menu then follows the pointer. ←/→ step 16px (← at 180px folds, → on the rail unfolds),
// Home or a double-click resets. The rail state is app.js's: it comes in as isRail/setRail (setRail is the compact
// button's own path), and locked() hides the handle while the rail or the phone drawer is forced. The width is the
// aside's --side-w, never an inline width: the rail and the phone drawer rules must keep winning.
export const SIDE_W_KEY = 'worca-cc.sidebar.width';
export const SIDE_W_MIN = 180;
export const SIDE_W_MAX = 400;
export const SIDE_W_DEFAULT = 224;
export const SIDE_SNAP = 140;
export const SIDE_RAIL_W = 60;
export const SIDE_KEY_STEP = 16;

function readStore(storage, key) { try { return storage ? storage.getItem(key) : null; } catch { return null; } }
function writeStore(storage, key, v) { try { if (storage) storage.setItem(key, v); } catch { /* private mode */ } }
function dropStore(storage, key) { try { if (storage) storage.removeItem(key); } catch { /* private mode */ } }

/** A width as the full menu takes it: nothing usable → the default; else rounded into 180 to min(400, cap), never under 180. */
export function clampSideWidth(px, cap = Infinity) {
  if (px === null || px === undefined || px === '') return SIDE_W_DEFAULT;
  const n = Number(px);
  if (!Number.isFinite(n)) return SIDE_W_DEFAULT;
  const c = Number(cap);
  const hi = Math.max(SIDE_W_MIN, Math.min(SIDE_W_MAX, Number.isNaN(c) ? SIDE_W_MAX : c));
  return Math.min(hi, Math.max(SIDE_W_MIN, Math.round(n)));
}

/** The stored width: null when nothing usable is stored (the default, nothing chosen), else clamped. */
export function storedSideWidth(raw) {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? clampSideWidth(n) : null;
}

/** What a drag's pointer asks for, `x` px from the menu's left edge: the rail under 140, else the full menu. */
export function dragTarget(x, cap = Infinity) {
  return x < SIDE_SNAP ? { rail: true } : { rail: false, width: clampSideWidth(x, cap) };
}

/**
 * @param {{ doc: Document, win: Window, storage: Storage|null, aside: HTMLElement, isRail: () => boolean,
 *   setRail: (on: boolean) => void, locked: () => boolean, room?: () => number }} o
 */
export function mountSideResize({ doc, win, storage, aside, isRail, setRail, locked, room = () => Infinity }) {
  const handle = doc.createElement('div');
  handle.className = 'side-resize';
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-controls', 'side-rail');
  handle.setAttribute('aria-label', 'Resize the menu');
  handle.setAttribute('aria-valuemin', String(SIDE_RAIL_W));
  handle.setAttribute('aria-valuemax', String(SIDE_W_MAX));
  handle.tabIndex = 0;
  aside.append(handle);

  let chosen = storedSideWidth(readStore(storage, SIDE_W_KEY));   // the person's width; null = the default
  let drag = null;
  const roomNow = () => { const r = Number(room()); return Number.isNaN(r) ? Infinity : r; };
  const width = () => chosen ?? SIDE_W_DEFAULT;
  const shown = () => Math.max(SIDE_W_MIN, Math.min(width(), roomNow()));
  // Called on every rail repaint: write only what changed (an equal attribute write still queues a mutation record).
  const attr = (name, value) => { if (handle.getAttribute(name) !== value) handle.setAttribute(name, value); };
  const paint = () => {
    const w = shown();
    if (w !== SIDE_W_DEFAULT) aside.style.setProperty('--side-w', `${w}px`);
    else aside.style.removeProperty('--side-w');
    const hide = !!locked();
    if (handle.hidden !== hide) handle.hidden = hide;
    const rail = isRail();
    attr('aria-valuenow', String(rail ? SIDE_RAIL_W : w));
    attr('aria-valuetext', rail ? 'Icons only' : `${w} pixels`);
  };
  const reset = () => { chosen = null; dropStore(storage, SIDE_W_KEY); paint(); };

  function end() {
    if (!drag) return;
    const { startChosen } = drag;
    drag = null;
    doc.removeEventListener('pointermove', onMove);
    doc.removeEventListener('pointerup', end);
    doc.removeEventListener('pointercancel', end);
    win.removeEventListener('blur', end);
    aside.classList.remove('is-resizing');
    doc.body.classList.remove('side-resizing');
    if (isRail()) {
      // Ended on the rail: the width stays the one chosen before the drag, so the button later unfolds to it.
      chosen = startChosen;
      paint();
    } else if (chosen !== startChosen) writeStore(storage, SIDE_W_KEY, String(chosen));
  }
  function onMove(e) {
    if (!drag) return;
    if (!e.buttons || locked()) { end(); return; }          // a release this document never saw (over an iframe), or a lock
    const r = roomNow();
    const t = dragTarget(e.clientX - drag.left + drag.offset, r);
    if (t.rail) {
      if (!isRail()) setRail(true);
      return;
    }
    // At the cap the pointer asks for at least the room: a wider choice from before the drag stays (the cap never
    // changes the stored width); inside the room the pointer's width is the choice.
    chosen = t.width >= r && (drag.startChosen ?? SIDE_W_DEFAULT) >= r ? drag.startChosen : t.width;
    if (isRail()) setRail(false);
    paint();
  }
  const onDown = (e) => {
    if (e.button !== 0 || drag || locked()) return;
    e.preventDefault();
    try { handle.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ }
    // The left edge is read once: the snap is decided by the pointer, never by the menu's own changing width.
    const left = aside.getBoundingClientRect().left;
    const edge = isRail() ? SIDE_RAIL_W : shown();
    drag = { left, offset: edge - (e.clientX - left), startChosen: chosen };
    aside.classList.add('is-resizing');
    doc.body.classList.add('side-resizing');
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', end);
    doc.addEventListener('pointercancel', end);
    win.addEventListener('blur', end);
  };
  const onKey = (e) => {
    if (locked() || e.altKey || e.ctrlKey || e.metaKey) return;   // Alt+Left is the browser's Back
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (isRail()) { setRail(false); return; }
      if (shown() < width()) return;                          // the cap holds a wider choice: keep it stored
      chosen = clampSideWidth(shown() + SIDE_KEY_STEP, roomNow());
      writeStore(storage, SIDE_W_KEY, String(chosen));
      paint();
    } else if (e.key === 'ArrowLeft') {
      if (isRail()) return;
      e.preventDefault();
      if (shown() <= SIDE_W_MIN) { setRail(true); return; }
      chosen = clampSideWidth(shown() - SIDE_KEY_STEP, roomNow());
      writeStore(storage, SIDE_W_KEY, String(chosen));
      paint();
    } else if (e.key === 'Home') {
      e.preventDefault();
      reset();
    }
  };
  const onDbl = (e) => {
    if (locked()) return;
    e.preventDefault();
    reset();
  };
  handle.addEventListener('pointerdown', onDown);
  handle.addEventListener('keydown', onKey);
  handle.addEventListener('dblclick', onDbl);
  handle.addEventListener('focus', paint);                   // aria-valuenow is current when a screen reader lands here
  paint();

  return {
    width,
    shown,
    paint,
    reset,
    destroy() {
      end();
      handle.removeEventListener('pointerdown', onDown);
      handle.removeEventListener('keydown', onKey);
      handle.removeEventListener('dblclick', onDbl);
      handle.removeEventListener('focus', paint);
      handle.remove();
      aside.style.removeProperty('--side-w');
    },
  };
}
