// tools/kit/inspect.mjs — the jig's inspector. While Shift is held and the pointer moves, it outlines the library
// component under the pointer (the element itself or its nearest ancestor that is one, so a button's label names the
// button) and says what the library knows about it (component, variant, size, shape, tone, owner file, from
// describe()), what it measures (text size, weight, family; box height, corner), and which feature rules set a look on
// it or on the element the pointer is on (from /kit/outside-look.json). It says "set by", never "wins":
// the list is every outside rule whose selector matches, not the cascade's answer.
//
// While armed, window-capture listeners swallow the page's pointer, mouse, click, dblclick, auxclick and contextmenu events,
// and prevent the default of mousedown, click, dblclick, auxclick and contextmenu: stopping alone would still follow a link, toggle a
// checkbox or move the focus. Everything that arms also disarms: Shift up, any other key, blur, visibilitychange, a
// pointer event without Shift, or the pointer over the text field that has the focus. Nothing here can stick.
// The module has no imports: jig.mjs hands it describe(), the component list and the rule loader.

/** Events swallowed while armed. */
export const STOPPED = Object.freeze(['pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointerenter',
  'pointerleave', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave',
  'click', 'dblclick', 'auxclick', 'contextmenu']);
/** The subset whose default action is also cancelled while armed. */
export const PREVENTED = Object.freeze(['mousedown', 'click', 'dblclick', 'auxclick', 'contextmenu']);
const MOVES = new Set(['pointermove', 'mousemove']);
const TEXT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number', 'date', 'datetime-local', 'month', 'week', 'time']);

/** True for an element the user types into: a textarea, a text-like input, or a contenteditable. */
export function isTextField(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.localName;
  if (tag === 'textarea') return true;
  if (tag === 'input') return TEXT_TYPES.has((el.getAttribute('type') ?? '').toLowerCase());
  const ce = el.closest?.('[contenteditable]');
  return !!ce && ce.getAttribute('contenteditable') !== 'false';
}

/** True when `target` is, or is inside, the text field that has the focus. A plain "a field has the focus" test would switch the jig off on Chat. */
export function overFocusedField(target, doc) {
  const active = doc.activeElement;
  if (!active || active === doc.body || !isTextField(active)) return false;
  return active === target || active.contains(target);
}

/** The owner file of a registry component, as the checks name it: the library file when it has one. */
export function ownerFile(component) {
  return `ui/public/${component.css.find((f) => f.startsWith('design-system/')) ?? component.css[0]}`;
}

/**
 * What the library says about an element: `{ component, variant, size, shape, tone, owner }` (names, `owner` a file
 * path) or null when no registry component's base class is on it.
 */
export function lookup(el, describe, components) {
  const found = describe([...el.classList], components);
  if (!found) return null;
  const c = components.find((x) => x.id === found.component);
  return { ...found, owner: c ? ownerFile(c) : null };
}

/**
 * The library component the pointer is on: `{ el, info }` for `el` itself or its nearest ancestor that is a registry
 * component (the pointer mostly lands on a button's label or icon, not the button), or null when none is. Stops at <body>.
 */
export function componentHost(el, describe, components) {
  for (let n = el; n && n.nodeType === 1 && n.localName !== 'body' && n.localName !== 'html'; n = n.parentElement) {
    const info = lookup(n, describe, components);
    if (info) return { el: n, info };
  }
  return null;
}

/** One quiet line of what the element measures: text size, weight and family; box height and corner. */
export function measures(el, win) {
  const cs = win.getComputedStyle ? win.getComputedStyle(el) : null;
  if (!cs) return '';
  const family = String(cs.fontFamily || '').split(',')[0].replace(/["']/g, '').trim();
  const r = el.getBoundingClientRect();
  const radius = cs.borderTopLeftRadius && cs.borderTopLeftRadius !== '0px' ? ` · corner ${cs.borderTopLeftRadius}` : '';
  return `text ${cs.fontSize} · ${cs.fontWeight}${family ? ` · ${family}` : ''}   box ${Math.round(r.height)}px${radius}`;
}

/**
 * The outside rules that set a look on `el`: `[{ rule, conditions }]`. A rule counts when its selector matches the element
 * (a selector the browser cannot parse, or a pseudo-element, never matches) and every `@media` head of its wrapper is true
 * in `win`; `@container` and `@supports` heads cannot be evaluated here, so they come back as text in `conditions`.
 */
export function matchingRules(el, rules, win) {
  const out = [];
  for (const rule of rules) {
    let hit = false;
    try { hit = el.matches(rule.selector); } catch { hit = false; }
    if (!hit) continue;
    const conditions = [];
    let live = true;
    for (const head of String(rule.media ?? '').split(/(?=@(?:media|container|supports)\b)/).map((h) => h.trim()).filter(Boolean)) {
      if (head.startsWith('@media')) {
        let on = true;
        try { on = win.matchMedia ? win.matchMedia(head.slice(6).trim()).matches : true; } catch { on = true; }
        if (!on) { live = false; break; }
      } else conditions.push(head);
    }
    if (live) out.push({ rule, conditions });
  }
  return out;
}

const STYLE = `
:host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
.box { position: fixed; box-sizing: border-box; outline: 2px solid #e5484d; outline-offset: -1px; background: rgb(229 72 77 / 0.1); }
.tip { position: fixed; box-sizing: border-box; max-width: min(420px, calc(100vw - 16px)); max-height: calc(100vh - 16px); overflow: hidden;
  padding: 8px 10px; border-radius: 6px; background: #1b1b1f; color: #f2f2f4; font: 12px/1.4 ui-monospace, Menlo, monospace; white-space: pre-wrap; word-break: break-word; box-shadow: 0 4px 16px rgb(0 0 0 / 0.4); }
.tip b { font-weight: 600; }
.tip .dim { color: #a0a0aa; }
.tip .warn { color: #f5a524; font-weight: 700; }
[hidden] { display: none !important; }
`;

const LABELS = [['variant', 'variant'], ['size', 'size'], ['shape', 'shape'], ['tone', 'tone']];

/**
 * Installs the inspector on a window and returns `{ host, isArmed, arm, disarm, destroy }`. Listeners are registered
 * before this returns, so they run ahead of the app's. `describe`/`components` are the registry's (tools/kit/describe.mjs,
 * registry.mjs); `loadRules()` resolves the `rules` array of /kit/outside-look.json (called on first arming; a failed call is retried on the next).
 */
export function createInspector({ win = window, describe, components, loadRules }) {
  const doc = win.document;
  const host = doc.createElement('div');
  host.setAttribute('data-kit-jig', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = STYLE;
  const box = doc.createElement('div'); box.className = 'box'; box.hidden = true;
  const tip = doc.createElement('div'); tip.className = 'tip'; tip.hidden = true;
  shadow.append(style, box, tip);
  (doc.documentElement ?? doc).append(host);

  let armed = false;
  let target = null;
  let at = { x: 0, y: 0 };
  let rules = null;          // the loaded rules, or null
  let rulesError = null;     // why the last load failed; the next arming retries
  let loading = null;

  const text = (parent, str, tag = 'div', cls = '') => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    n.textContent = str;
    parent.append(n);
    return n;
  };

  function render() {
    if (!armed || !target) { box.hidden = true; tip.hidden = true; return; }
    const host = componentHost(target, describe, components);
    const shown = host?.el ?? target;
    const r = shown.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    box.hidden = false;
    tip.replaceChildren();
    const sig = (el) => `${el.localName}${el.classList.length ? `.${[...el.classList].join('.')}` : ''}`;
    text(tip, sig(shown), 'div', 'dim');
    if (host) {
      const { info } = host;
      const b = text(tip, '', 'div');
      text(b, info.component, 'b');
      const parts = LABELS.filter(([k]) => info[k]).map(([k, label]) => `${label}: ${info[k]}`);
      if (parts.length) b.append(`  ${parts.join(' · ')}`);
      if (info.owner) text(tip, `owner: ${info.owner}`, 'div', 'dim');
      if (shown !== target) text(tip, `pointer on: ${sig(target)}`, 'div', 'dim');
    } else {
      const warn = text(tip, '', 'div', 'off-lib');
      text(warn, '\u26A0', 'span', 'warn').setAttribute('aria-hidden', 'true');
      warn.append(' not in the library');
    }
    const m = measures(shown, win);
    if (m) text(tip, m, 'div', 'dim');
    if (Array.isArray(rules)) {
      const seen = new Set();
      const hits = [...matchingRules(shown, rules, win), ...(shown !== target ? matchingRules(target, rules, win) : [])]
        .filter((h) => !seen.has(h.rule) && seen.add(h.rule));
      text(tip, hits.length ? `look set by ${hits.length} feature rule${hits.length === 1 ? '' : 's'}:` : 'no feature rule sets a look on it', 'div', 'dim');
      for (const { rule, conditions } of hits) {
        const sel = text(tip, rule.selector, 'div');
        const where = [...conditions, `${rule.file}:${rule.line}`].join('  ');
        text(sel, `  ${where}`, 'span', 'dim');
        for (const [prop, value] of Object.entries(rule.props)) text(tip, `  ${prop}: ${value}`);
      }
    } else if (rulesError) text(tip, `feature rules unavailable: ${rulesError}`, 'div', 'dim');
    else text(tip, 'loading feature rules…', 'div', 'dim');
    tip.hidden = false;
    const w = tip.offsetWidth || 0; const h = tip.offsetHeight || 0;
    const vw = win.innerWidth || 0; const vh = win.innerHeight || 0;
    let x = at.x + 14; let y = at.y + 14;
    if (vw && x + w > vw - 8) x = Math.max(8, at.x - w - 14);
    if (vh && y + h > vh - 8) y = Math.max(8, at.y - h - 14);
    tip.style.left = `${x}px`; tip.style.top = `${y}px`;
  }

  function load() {
    if (Array.isArray(rules) || loading) return;
    rulesError = null;
    loading = Promise.resolve().then(loadRules).then(
      (list) => { rules = Array.isArray(list) ? list : []; },
      (err) => { rulesError = String(err && err.message ? err.message : err); },
    ).then(() => { loading = null; if (armed) render(); });
  }

  function disarm() {
    if (!armed) return;
    armed = false; target = null;
    render();
  }

  function onPointer(e) {
    if (!e.shiftKey) { disarm(); return; }
    if (!armed) {
      if (!MOVES.has(e.type) || e.buttons || overFocusedField(e.target, doc)) return;
      armed = true;
      load();
    } else if (overFocusedField(e.target, doc)) { disarm(); return; }
    e.stopImmediatePropagation();
    if (PREVENTED.includes(e.type)) e.preventDefault();
    if (MOVES.has(e.type)) {
      target = e.target?.nodeType === 1 ? e.target : target;
      at = { x: e.clientX ?? 0, y: e.clientY ?? 0 };
      render();
    }
  }

  const onKeyDown = (e) => { if (e.key !== 'Shift') disarm(); };
  const onKeyUp = (e) => { if (e.key === 'Shift') disarm(); };
  const onBlur = (e) => { if (e.target === win) disarm(); };
  const onVisibility = () => disarm();

  for (const type of STOPPED) win.addEventListener(type, onPointer, true);
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('keyup', onKeyUp, true);
  win.addEventListener('blur', onBlur, true);
  doc.addEventListener('visibilitychange', onVisibility, true);

  function destroy() {
    disarm();
    for (const type of STOPPED) win.removeEventListener(type, onPointer, true);
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('keyup', onKeyUp, true);
    win.removeEventListener('blur', onBlur, true);
    doc.removeEventListener('visibilitychange', onVisibility, true);
    host.remove();
  }

  return { host, isArmed: () => armed, disarm, destroy };
}
