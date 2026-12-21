// tools/kit/dock.mjs — the jig's token dock: one slider for each radius (--r-xs … --r-lg) and control height (--h-sm …
// --h-lg). A slider writes its token to document.documentElement.style, so the whole app redraws at once. Nothing is stored:
// a reload brings the real values back. Reset removes exactly the properties the dock set; Copy puts `:root{…}` with the
// changed tokens only on the clipboard, ready to paste into the shell's token block.
//
// The app closes menus and popovers from document-capture listeners, so stopping an event at the host would be too late.
// One window-capture listener hides pointer, mouse, click, focusin and key events whose composedPath() includes the host
// from everything after it (stopPropagation, never preventDefault: a slider must still drag and take the arrow keys), and
// runs the dock's button actions itself, because the stopped click never reaches a listener inside the dock.
// The header's button collapses the dock to that one line, and opens it again; collapsed, the header counts the tokens
// that are changed, so a change in force is never hidden. The choice is kept in localStorage (COLLAPSED_KEY), only the
// choice: token values are never stored.
// The module has no imports: jig.mjs calls createDock().

/** The tokens the dock moves: name, slider range and the value used when the page gives none (px). */
export const TOKENS = Object.freeze([
  { name: '--r-xs', min: 0, max: 24, fallback: 4 },
  { name: '--r-sm', min: 0, max: 24, fallback: 6 },
  { name: '--r-md', min: 0, max: 32, fallback: 8 },
  { name: '--r-lg', min: 0, max: 40, fallback: 12 },
  { name: '--h-sm', min: 20, max: 48, fallback: 28 },
  { name: '--h-md', min: 24, max: 56, fallback: 32 },
  { name: '--h-lg', min: 28, max: 64, fallback: 40 },
].map(Object.freeze));

/** The localStorage key that remembers a collapsed dock. */
export const COLLAPSED_KEY = 'worca-kit-dock-collapsed';

/** Events whose path through the host is hidden from the app. */
export const HIDDEN = Object.freeze(['pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointerenter',
  'pointerleave', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave',
  'click', 'dblclick', 'auxclick', 'contextmenu', 'focusin', 'keydown', 'keyup', 'keypress']);

const STYLE = `
:host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
.dock { position: fixed; right: 12px; bottom: 12px; box-sizing: border-box; width: 240px; padding: 10px 12px; pointer-events: auto;
  border-radius: 8px; background: #1b1b1f; color: #f2f2f4; font: 12px/1.4 ui-monospace, Menlo, monospace; box-shadow: 0 4px 16px rgb(0 0 0 / 0.4); }
.head { display: flex; align-items: center; gap: 8px; }
.dock h2 { flex: 1; margin: 0; font: inherit; font-weight: 600; }
.body { margin-top: 6px; }
.dock.collapsed { width: auto; padding: 6px 8px 6px 12px; }
.dock.collapsed .body { display: none; }
.toggle { width: 22px; height: 22px; padding: 0; border: 1px solid #55555f; border-radius: 4px; background: #2a2a31; color: inherit; font: inherit; line-height: 1; cursor: pointer; }
.row { display: grid; grid-template-columns: 44px 1fr 38px; align-items: center; gap: 6px; margin: 2px 0; }
.row input { width: 100%; margin: 0; }
.val { text-align: right; color: #a0a0aa; }
.bar { display: flex; gap: 6px; margin-top: 8px; }
.bar button { flex: 1; padding: 4px 8px; border: 1px solid #55555f; border-radius: 4px; background: #2a2a31; color: inherit; font: inherit; cursor: pointer; }
.status { min-height: 1.4em; margin-top: 6px; color: #a0a0aa; }
`;

const px = (n) => `${n}px`;

/**
 * Installs the dock on a window and returns `{ host, changed, copy, reset, destroy, isCollapsed, setCollapsed }`. `clipboard` has `writeText(text)`
 * (default `win.navigator.clipboard`). Listeners are registered before this returns.
 */
export function createDock({ win = window, clipboard } = {}) {
  const doc = win.document;
  const root = doc.documentElement;
  const host = doc.createElement('div');
  host.setAttribute('data-kit-dock', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = STYLE;
  const panel = doc.createElement('div');
  panel.className = 'dock';
  const head = doc.createElement('div');
  head.className = 'head';
  const title = doc.createElement('h2');
  title.textContent = 'tokens';
  const toggle = doc.createElement('button');
  toggle.type = 'button';
  toggle.className = 'toggle';
  toggle.setAttribute('data-action', 'toggle');
  head.append(title, toggle);
  const body = doc.createElement('div');
  body.className = 'body';
  body.id = 'kit-dock-body';
  toggle.setAttribute('aria-controls', body.id);
  panel.append(head, body);

  const startOf = (t) => {
    const raw = root.style.getPropertyValue(t.name) || (win.getComputedStyle ? win.getComputedStyle(root).getPropertyValue(t.name) : '');
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) ? n : t.fallback;
  };

  const start = new Map();     // token name → value when the dock opened
  const touched = new Set();   // token names the dock wrote to the root
  const sliders = new Map();
  const outputs = new Map();
  for (const t of TOKENS) {
    const from = startOf(t);
    start.set(t.name, from);
    const row = doc.createElement('label');
    row.className = 'row';
    const name = doc.createElement('span');
    name.textContent = t.name.slice(2);
    const input = doc.createElement('input');
    input.type = 'range';
    input.min = String(Math.min(t.min, from));
    input.max = String(Math.max(t.max, from));
    input.step = '1';
    input.value = String(from);
    input.setAttribute('data-token', t.name);
    const out = doc.createElement('span');
    out.className = 'val';
    out.textContent = px(from);
    row.append(name, input, out);
    body.append(row);
    sliders.set(t.name, input);
    outputs.set(t.name, out);
  }

  const bar = doc.createElement('div');
  bar.className = 'bar';
  for (const [action, label] of [['reset', 'Reset'], ['copy', 'Copy']]) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.setAttribute('data-action', action);
    b.textContent = label;
    bar.append(b);
  }
  const status = doc.createElement('div');
  status.className = 'status';
  body.append(bar, status);
  shadow.append(style, panel);
  (root ?? doc).append(host);

  const say = (msg) => { status.textContent = msg; };
  const store = (() => { try { return win.localStorage ?? null; } catch { return null; } })();
  let collapsed = false;
  try { collapsed = store?.getItem(COLLAPSED_KEY) === '1'; } catch { collapsed = false; }

  /** Draws the header: the toggle's sign and label, and, collapsed, how many tokens are changed. */
  function drawHead() {
    panel.classList.toggle('collapsed', collapsed);
    toggle.textContent = collapsed ? '+' : '\u2212';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Open the token dock' : 'Collapse the token dock');
    const n = changed().length;
    title.textContent = collapsed && n ? `tokens · ${n} changed` : 'tokens';
  }

  /** Collapses or opens the dock (no argument: the other way) and remembers it. */
  function setCollapsed(next = !collapsed) {
    collapsed = Boolean(next);
    try { if (collapsed) store?.setItem(COLLAPSED_KEY, '1'); else store?.removeItem(COLLAPSED_KEY); } catch { /* private mode */ }
    drawHead();
  }

  /** The tokens whose value now differs from the one the dock opened with, as `[name, value]`. */
  function changed() {
    return TOKENS.filter((t) => touched.has(t.name) && Number(sliders.get(t.name).value) !== start.get(t.name))
      .map((t) => [t.name, Number(sliders.get(t.name).value)]);
  }

  function reset() {
    for (const name of touched) root.style.removeProperty(name);
    touched.clear();
    for (const t of TOKENS) {
      sliders.get(t.name).value = String(start.get(t.name));
      outputs.get(t.name).textContent = px(start.get(t.name));
    }
    say('reset');
    drawHead();
  }

  async function copy() {
    const list = changed();
    if (!list.length) { say('nothing changed'); return; }
    const text = `:root{${list.map(([n, v]) => `${n}:${px(v)}`).join(';')}}`;
    try {
      const clip = clipboard ?? win.navigator?.clipboard;
      if (!clip?.writeText) throw new Error('no clipboard');
      await clip.writeText(text);
      say('copied');
    } catch (err) {
      say(`copy failed: ${err && err.message ? err.message : err}`);
    }
  }

  const ACTIONS = { reset, copy, toggle: () => setCollapsed() };

  function onInput(e) {
    const name = e.target?.getAttribute?.('data-token');
    if (!name || !sliders.has(name)) return;
    const v = Number(e.target.value);
    root.style.setProperty(name, px(v));
    touched.add(name);
    outputs.get(name).textContent = px(v);
  }
  shadow.addEventListener('input', onInput);
  drawHead();

  function onEvent(e) {
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.includes(host)) return;
    e.stopPropagation();
    if (e.type !== 'click') return;
    const button = path.find((n) => n.nodeType === 1 && n.hasAttribute?.('data-action'));
    const run = button && ACTIONS[button.getAttribute('data-action')];
    if (run) run();
  }
  for (const type of HIDDEN) win.addEventListener(type, onEvent, true);

  function destroy() {
    for (const type of HIDDEN) win.removeEventListener(type, onEvent, true);
    shadow.removeEventListener('input', onInput);
    for (const name of touched) root.style.removeProperty(name);
    touched.clear();
    host.remove();
  }

  return { host, changed, copy, reset, destroy, isCollapsed: () => collapsed, setCollapsed };
}
