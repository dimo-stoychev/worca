// ui/public/run-line.mjs — the run page's one-line status bar, as a painter (run page restyle, plan 1). It draws a line
// from src/shared/run-line.mjs into a host of any width and can be called on every frame: one stop per step, the bubble
// on the running step, the steps that wait under the line, the way back, the task strip and the round chip. The line
// is pure; what the painter needs between frames (the skeleton, the measured names, the last layout and snapshot, the
// last value written to each attribute, style and text it owns) lives in a WeakMap keyed by the host, so a frame that
// changes nothing writes nothing. Layout and motion are proved in a browser by tools/verify-run-line-cdp.mjs.
import { icon } from './icons.mjs';
import { sanitizeIcon } from '../../src/shared/graph/manifest.mjs';
import { SCRIPT_GLYPH } from '../../src/shared/graph/script-icons.mjs';
import { USER_AGENT_ICON } from './graph/view.mjs';
import { runScreenNarrow } from './run-width.mjs';

/** A step's x on the line, in percent of the zone. */
const xOf = (i, n) => ((i + 0.5) / n) * 100;
/** The widest name a bubble shows before it ends in "…" (`.rl-nm` max-width). */
const NM_MAX = 260;

/**
 * The line's geometry (C13): whether the names under the dots fit, which waiting bubbles keep their names, the zone's
 * height, which names go, the dots of many steps and the task strip.
 * @param {{n:number, W:number, narrow:boolean, nameW:number[], nmW:number[], cur:number, parked:{j:number,t:number}[],
 *   arrow:{j:number,t:number}|null, tasks:number}} input
 * @returns {{names:boolean, zoneH:number, compact:number[], gone:boolean[], dense:number, cellsW:number, merged:boolean}}
 */
export function layoutRunLine({ n, W, narrow, nameW, nmW, cur, parked, arrow, tasks }) {
  const px = (i) => (xOf(i, n) * W) / 100;
  // A name's box: its label, plus the check and its gap (always reserved, so the answer stays as steps finish).
  const box = (i) => {
    const w = (Number(nameW[i]) || 0) + 17;
    return { l: px(i) - w / 2, r: px(i) + w / 2 };
  };
  let names = !narrow && W > 0 && n > 0;
  for (let i = 0; names && i < n; i += 1) {
    const b = box(i);
    if (b.l < 0 || b.r > W) names = false;
    else if (i > 0 && b.l - box(i - 1).r < 12) names = false;
  }

  // Waiting bubbles: the canvas's rule (StatusLinePipeline.dc.html:234-248). Each pass takes every span from the flags
  // at its start, then flips.
  const waits = (Array.isArray(parked) ? parked : []).map((p) => ({ j: p.j, t: p.t, compact: false }));
  const span = (f) => {
    const w = f.compact ? 32 : Math.min(Number(nmW[f.j]) || 0, NM_MAX) + 48;
    const l = Math.max(0, Math.min(px(f.j) - w / 2, W - w));
    return { l, r: l + w };
  };
  for (let pass = 0; pass < 8; pass += 1) {
    const spans = waits.map(span);
    const flip = new Set();
    waits.forEach((f, i) => { if (!f.compact && spans[i].l < px(f.t) + 14) flip.add(i); });
    for (let i = 0; i < waits.length; i += 1) {
      for (let k = i + 1; k < waits.length; k += 1) {
        if (waits[i].compact && waits[k].compact) continue;
        if (spans[i].l < spans[k].r + 6 && spans[k].l < spans[i].r + 6) { flip.add(i); flip.add(k); }
      }
    }
    const changed = [...flip].filter((i) => !waits[i].compact);
    if (!changed.length) break;
    for (const i of changed) waits[i].compact = true;
  }
  const spans = waits.map(span);

  const waiting = new Set(waits.map((f) => f.j));
  const gone = Array.from({ length: n }, (_, i) => {
    if (i === cur || waiting.has(i)) return true;
    if (arrow && i > arrow.t && i < arrow.j) return true;
    const b = box(i);
    return spans.some((s) => b.l < s.r + 6 && s.l < b.r + 6);
  });

  const per = n > 0 ? W / n : 0;
  const total = Number(tasks) || 0;
  const cellsW = narrow ? 54 : Math.min(Math.max(19 * total - 3, 0), 149);
  return {
    names,
    zoneH: names || waits.length ? 84 : 52,
    compact: waits.filter((f) => f.compact).map((f) => f.j),
    gone,
    dense: W > 0 && per < 4 ? 2 : W > 0 && per < 8 ? 1 : 0,
    cellsW,
    merged: total >= 2 && (cellsW - 3 * (total - 1)) / total < 3,
  };
}

/** The step colours the stylesheet restates (`.rl-ava.h-<fam>`, the graph's pairs). */
const FAMILIES = new Set(['flow', 'violet', 'blue', 'green', 'red', 'peach', 'amber', 'teal', 'pink', 'indigo', 'lime', 'cocoa',
  'slate']);
/** The way back's arrowhead (the canvas's own path). */
const ARROWHEAD = '<svg width="10" height="7" viewBox="0 0 10 7" fill="none" stroke="currentColor" stroke-width="1.8" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M1 6l4-4.5 4 4.5"></path></svg>';
/** The most cells a strip draws one per task: from 26 tasks wide (10 narrow) it merges into four parts. */
const CELLS_ORDER = ['done', 'fail', 'now', 'todo'];

const pct = (v) => `${Math.round(v * 1000) / 1000}%`;
const famClass = (s) => `h-${FAMILIES.has(s.fam) ? s.fam : s.kind === 'script' ? 'amber' : 'blue'}`;
/** A step's icon in the painter's own wrapper: the sanitized meta glyph, else the agent's or the script's. */
const avaSvg = (s) => '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
  + `${sanitizeIcon(s.icon) || (s.kind === 'script' ? SCRIPT_GLYPH : USER_AGENT_ICON)}</svg>`;

/**
 * The class table (C15): each dot, name and pill's classes, the arrow and the knob.
 * @param {object|null} before the previous paint's snapshot, null on a still paint
 * @param {object} now the line
 * @param {{gone:boolean[], compact:number[]}} layout
 * @returns {{pill:string[], dot:string[], name:string[], arrowOn:boolean, knobGone:boolean,
 *   glide:{from:number, to:number, k:number}|null}}
 */
export function lineClasses(before, now, layout) {
  const steps = now.steps;
  const n = steps.length;
  const c = now.full ? n : now.cur;
  const waits = new Set(now.parked.map((p) => p.j));
  const maxP = Math.max(-1, ...waits);
  const also = new Set(now.also);
  const compact = new Set(layout.compact);
  // The bubble glides when it moves between two stops of one set of steps, neither of them waiting, with no way back
  // drawn: any distance, either way (D13). A still paint has no `before`.
  const glide = before && before.key === now.key && before.cur >= 0 && now.cur >= 0 && before.cur !== now.cur
    && !before.parked.includes(now.cur) && !waits.has(before.cur) && !now.arrow
    ? { from: before.cur, to: now.cur, k: Math.abs(now.cur - before.cur) } : null;
  // A tone change on the bubble's own step: the ring fades instead of jumping.
  const toneStep = !!before && now.cur >= 0 && before.cur === now.cur && before.tone !== now.tone;
  const right = !!glide && glide.to > glide.from;
  const dot = steps.map((s, i) => {
    if (also.has(i)) return 'rl-dot is-run';
    if (i <= c) return i === c || (s.state !== 'todo' && s.state !== 'skipped') ? 'rl-dot is-on' : 'rl-dot is-skip';
    if (i <= maxP) return 'rl-dot is-held';
    return s.state === 'done' ? 'rl-dot is-ahead' : 'rl-dot is-todo';
  });
  const name = steps.map((s, i) => `rl-name ${layout.gone[i] ? 'is-gone' : also.has(i) ? 'is-also'
    : s.state === 'done' ? 'is-done' : 'is-up'}`);
  const pill = steps.map((s, i) => {
    if (i === now.cur && !now.full) {
      return `rl-pill is-cur${now.chip ? ' has-rc' : ''}${toneStep ? ' tone-step' : ''}${glide ? (right ? ' in-l' : ' in-r') : ''}`;
    }
    if (waits.has(i)) return `rl-pill is-park${compact.has(i) ? ' is-compact' : ''}`;
    if (glide && i === glide.from) return `rl-pill is-off ${right ? 'out-r' : 'out-l'}`;
    return 'rl-pill is-off';
  });
  return { pill, dot, name, arrowOn: !!now.arrow, knobGone: now.full || now.cur < 0, glide };
}

/** The classes a change puts on a pill for one change: kept until the next snapshot change, so a repeated frame never
 *  restarts a glide, and dropped by a still paint; a glide's class also goes once its animation ended (`glideEnded`). */
const MOTION = new Set(['tone-step', 'in-l', 'in-r', 'out-l', 'out-r']);
const motionOf = (cls) => cls.split(' ').filter((c) => MOTION.has(c)).map((c) => ` ${c}`).join('');
/** A glide's own animations (`rl-in-l` …): the class each one plays from. */
const GLIDE_OF = new Map([['rl-in-l', 'in-l'], ['rl-in-r', 'in-r'], ['rl-out-l', 'out-l'], ['rl-out-r', 'out-r']]);
/**
 * A pill's glide animation ended: its class goes from that pill. A CSS animation starts over whenever its host is shown
 * again or moved, so a glide's class must not outlive the glide; it never goes earlier, since a class removed mid-glide
 * jumps the bubble to its end.
 */
function glideEnded(st, sk, e) {
  const c = GLIDE_OF.get(e.animationName);
  const i = c && st.sk === sk ? sk.pills.indexOf(e.target) : -1;
  if (i < 0 || !st.motion[i] || !st.motion[i].split(' ').includes(c)) return;
  st.motion[i] = st.motion[i].split(' ').filter((x) => x && x !== c).map((x) => ` ${x}`).join('');
  setClass(sk.pills[i], st.pillCls[i] + st.motion[i]);
}
/** What a change is read from: the bubble's step, who waits, the way back, the tone. */
const snapOf = (line) => ({ key: line.key, cur: line.cur, parked: line.parked.map((p) => p.j),
  arrow: line.arrow ? { j: line.arrow.j, t: line.arrow.t } : null, tone: line.tone, full: line.full });
const sameSnap = (a, b) => !!a && JSON.stringify(a) === JSON.stringify(b);
/** Runs `fn` two frames from now (two timeouts where frames are missing). A background tab runs no frame. */
function twoFrames(win, fn) {
  const next = win && typeof win.requestAnimationFrame === 'function' ? (f) => win.requestAnimationFrame(f)
    : (f) => setTimeout(f, 16);
  next(() => next(fn));
}

// ---- what the painter keeps per host, and its write cache: an equal className, attribute, text or `hidden` write
// still queues a mutation, so every value it owns goes through here. Each writer answers whether it wrote.
const STATE = new WeakMap();
const WRITTEN = new WeakMap();
function put(el, key, value, write) {
  let m = WRITTEN.get(el);
  if (!m) WRITTEN.set(el, (m = new Map()));
  if (m.has(key) && m.get(key) === value) return false;
  m.set(key, value);
  write();
  return true;
}
const setClass = (el, v) => put(el, 'class', v, () => { el.className = v; });
const setAttr = (el, name, v) => put(el, `@${name}`, v, () => (v == null ? el.removeAttribute(name) : el.setAttribute(name, v)));
const setStyle = (el, prop, v) => put(el, `s:${prop}`, v, () => el.style.setProperty(prop, v));
const setText = (el, v) => put(el, 'text', v, () => { el.textContent = v; });
const setHidden = (el, v) => put(el, 'hidden', v, () => { el.hidden = v; });
const setHtml = (el, v) => put(el, 'html', v, () => { el.innerHTML = v; });

/** Lets go of the host's observer. */
function release(st) {
  if (st.ro) st.ro.disconnect();
  st.ro = null;
  st.watched = null;
}

/** The zone's width, from one observer on `.rl-track` (it spans the zone and its height is fixed: never the zone or the
 *  host, whose height a re-layout changes inside the callback). A width that did not change does nothing; a host that
 *  left the page lets go. The repaint is the caller's last paint again, with its options. */
function watch(host, st, win) {
  if (st.watched === st.sk.track || !win || typeof win.ResizeObserver !== 'function') return;
  release(st);
  st.ro = new win.ResizeObserver((entries) => {
    if (!host.isConnected) { release(st); return; }
    const e = entries && entries[entries.length - 1];
    const w = e && e.contentRect ? e.contentRect.width : 0;
    if (w === st.W) return;
    st.W = w;
    if (st.line) paintRunLine(host, st.line, st.opts);
  });
  st.ro.observe(st.sk.track);
  st.watched = st.sk.track;
}

/** Once the fonts have arrived, the names are measured again (the widths read before were the fallback font's). The
 *  repaint is the caller's last paint again, with its options: a caller that gave a width and `narrow` (the chat's run
 *  card) is not painted by the run page's rules, and no observer is made for it. */
function afterFonts(host, st, doc) {
  const fonts = doc.fonts;
  if (!fonts || typeof fonts.ready?.then !== 'function') return;
  const sk = st.sk;
  fonts.ready.then(() => {
    if (st.sk !== sk || !host.isConnected) return;
    st.measured = null;
    if (st.line) paintRunLine(host, st.line, st.opts);
  }, () => {});
}

/**
 * The small map `runLineFor` keeps lines in: a hit needs the run's id, its generation and the signature, and makes the
 * id the newest; past `max` ids the least recently used is dropped.
 * @param {number} [max]
 * @returns {{get:(id:string, seq:number, sig:string, make:()=>object)=>object}}
 */
export function lineCache(max = 8) {
  const map = new Map();
  return {
    get(id, seq, sig, make) {
      const hit = map.get(id);
      map.delete(id);
      if (hit && hit.seq === seq && hit.sig === sig) {
        map.set(id, hit);
        return hit.line;
      }
      const line = make();
      map.set(id, { seq, sig, line });
      while (map.size > max) map.delete(map.keys().next().value);
      return line;
    },
  };
}

/** The skeleton for one set of steps: built once per `line.key`, then only written to. */
function build(doc, host, line) {
  const n = line.steps.length;
  const make = (tag, cls, parent) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.append(e);
    return e;
  };
  const rl = make('div', 'rl');
  rl.setAttribute('role', 'group');
  rl.setAttribute('aria-label', 'Run progress');
  rl.style.setProperty('--rl-n', String(n));
  const zone = make('div', 'rl-zone', rl);
  zone.setAttribute('aria-hidden', 'true');
  const arrow = make('span', 'rl-arrow', zone);
  arrow.innerHTML = ARROWHEAD;
  const sk = { rl, zone, arrow, names: [], lbs: [], hits: [], dots: [], boxes: [], pills: [], avas: [], nms: [], strips: [], rcs: [],
    rns: [], lis: [] };
  for (let i = 0; i < n; i += 1) {
    const name = make('span', 'rl-name', zone);
    name.style.left = pct(xOf(i, n));
    // The check folds to 0 in the stylesheet: an inline size would win over it.
    const ck = icon(doc, 'check', 12, 'rl-ck');
    ck.style.removeProperty('width');
    ck.style.removeProperty('height');
    name.append(ck);
    sk.names.push(name);
    sk.lbs.push(make('span', 'rl-lb', name));
  }
  for (let i = 0; i < n; i += 1) {
    const hit = make('span', 'rl-hit', zone);
    hit.style.left = pct((i / n) * 100);
    hit.style.width = pct(100 / n);
    sk.hits.push(hit);
  }
  const track = make('div', 'rl-track', zone);
  sk.track = track;
  sk.soft = make('span', 'rl-soft', track);
  sk.ink = make('span', 'rl-ink', track);
  for (let i = 0; i < n; i += 1) {
    const d = make('span', 'rl-dot', zone);
    d.style.left = pct(xOf(i, n));
    sk.dots.push(d);
  }
  sk.knob = make('span', 'rl-knob', zone);
  for (let i = 0; i < n; i += 1) {
    const x = xOf(i, n);
    const d = Math.min(x, 100 - x);
    const box = make('span', 'rl-box', zone);
    box.style.left = pct(x - d);
    box.style.width = pct(2 * d);
    box.style.flexDirection = x <= 50 ? 'row' : 'row-reverse';
    const pill = make('span', 'rl-pill', box);
    sk.avas.push(make('span', 'rl-ava', pill));
    sk.nms.push(make('span', 'rl-nm', pill));
    sk.strips.push(make('span', 'rl-cells', pill));
    const rc = make('span', 'rl-rc', pill);
    rc.append(icon(doc, 'rotate-ccw', 11));
    sk.rns.push(make('span', 'rl-rn', rc));
    sk.rcs.push(rc);
    sk.boxes.push(box);
    sk.pills.push(pill);
  }
  const foot = make('div', 'rl-foot', rl);
  sk.foot = foot;
  sk.prev = make('span', 'rl-prev', foot);
  sk.prev.append(icon(doc, 'check', 12));
  sk.prevLabel = make('span', 'rl-fl', sk.prev);
  sk.next = make('span', 'rl-next', foot);
  sk.nextWord = make('span', 'rl-fw', sk.next);
  sk.nextLabel = make('span', 'rl-fl', sk.next);
  const list = make('ol', 'rl-steps sr-only', rl);
  for (let i = 0; i < n; i += 1) sk.lis.push(make('li', '', list));
  sk.say = make('p', 'rl-say sr-only', rl);
  sk.say.setAttribute('role', 'status');
  host.replaceChildren(rl);
  return sk;
}

/** The task strip of the bubble's step: one cell per task, or four parts sized by the counts once merged. */
function paintStrip(doc, strip, tasks, layout) {
  setClass(strip, layout.merged ? 'rl-cells is-merged' : 'rl-cells');
  setStyle(strip, 'width', `${layout.cellsW}px`);
  let parts;
  if (layout.merged) {
    const count = Object.fromEntries(CELLS_ORDER.map((k) => [k, 0]));
    for (const c of tasks.cells) if (Object.hasOwn(count, c)) count[c] += 1;
    parts = CELLS_ORDER.filter((k) => count[k] > 0).map((k) => [k, count[k]]);
  } else parts = tasks.cells.map((c) => [c, 0]);
  put(strip, 'cells', parts.map(([k, g]) => `${k}:${g}`).join(','), () => {
    strip.replaceChildren(...parts.map(([k, grow]) => {
      const cell = doc.createElement('span');
      cell.className = `rl-cell is-${k}`;
      if (grow) cell.style.flexGrow = String(grow);
      return cell;
    }));
  });
}

/** The two halves under a bar too tight for names: the step before the bubble, and the next one (or the others running). */
function paintFoot(sk, line, names) {
  setHidden(sk.foot, names);
  const n = line.steps.length;
  const at = line.full ? n - 1 : line.cur - 1;
  const prevOn = !!line.foot.prev && at >= 0 && line.steps[at].state === 'done';
  setClass(sk.prev, prevOn ? 'rl-prev' : 'rl-prev is-gone');
  setText(sk.prevLabel, prevOn ? line.foot.prev : '');
  let word = line.foot.word;
  let label = line.foot.next;
  if (line.also.length) {
    word = 'Also running:';
    label = line.also.length === 1 ? line.steps[line.also[0]].label : `${line.also.length} steps`;
  }
  setText(sk.nextWord, word && label ? `${word} ` : word);
  setText(sk.nextLabel, label);
  setClass(sk.next, word || label ? 'rl-next' : 'rl-next is-gone');
}

/** The text widths of the names under the line and in the bubbles; null until every non-empty label reads above 0. */
function measure(sk, line, textWidth) {
  const read = (s, i, where) => (textWidth ? Number(textWidth(s.label, where)) || 0
    : (where === 'name' ? sk.lbs[i] : sk.nms[i]).scrollWidth);
  const nameW = line.steps.map((s, i) => read(s, i, 'name'));
  const nmW = line.steps.map((s, i) => read(s, i, 'nm'));
  // A label of spaces draws nothing (it reads 0): it counts as empty, or every frame would read every label again.
  const ok = line.steps.every((s, i) => !String(s.label || '').trim() || (nameW[i] > 0 && nmW[i] > 0));
  return ok ? { nameW, nmW } : null;
}

/**
 * Paints `line` into `host`: idempotent, safe on every frame.
 * @param {Element|null} host
 * @param {object|null} line runLine's line
 * @param {{width?:number, narrow?:boolean, textWidth?:(label:string, where:'name'|'nm')=>number}} [opts] the caller's
 *   own width, narrowness and reader of text widths (the chat's run card, tests, the proof). They hold until its next
 *   paint: the painter's own repaints (the fonts, a resize) use them too.
 */
export function paintRunLine(host, line, opts = {}) {
  if (!host) return;
  const doc = host.ownerDocument;
  let st = STATE.get(host);
  if (!st) {
    STATE.set(host, (st = { key: null, sk: null, W: 0, narrow: false, measured: null, layout: null, line: null, snap: null,
      motion: [], pillCls: [], still: false, stillTok: 0, sawWidth: false, ro: null, watched: null, lastW: null, opts: null }));
  }
  if (!line || !Array.isArray(line.steps) || !line.steps.length) {
    setHidden(host, true);
    release(st);
    st.line = null;
    // Hidden here, the glide is cancelled and no 0 width comes: the next show is a first width again (a still paint).
    st.sawWidth = false;
    return;
  }
  setHidden(host, false);
  // A still paint: the host's first, a new skeleton, the first with a width. Nothing moves on it.
  let still = false;
  if (!st.sk || st.key !== line.key) {
    release(st);
    const sk = build(doc, host, line);
    sk.zone.addEventListener('animationend', (e) => glideEnded(st, sk, e));
    st.sk = sk;
    st.key = line.key;
    st.measured = null;
    st.layout = null;
    st.snap = null;
    st.motion = [];
    // A skeleton's first paint says nothing: the sentence is for changes.
    st.sayKey = line.sayKey;
    still = true;
    afterFonts(host, st, doc);
  }
  const sk = st.sk;
  const steps = line.steps;
  const n = steps.length;
  const o = opts && typeof opts === 'object' ? opts : {};
  st.opts = o;
  if (typeof o.width !== 'number') watch(host, st, doc.defaultView);
  const W = typeof o.width === 'number' ? o.width : st.W;
  // The run screen's narrowness is read when the zone's width changes (a layout read: never on every frame).
  if (W !== st.lastW) {
    st.lastW = W;
    st.narrow = runScreenNarrow(host.closest('.rd, .hd'));
  }
  // A width of 0 (the host hidden) makes the next width a first one again: a CSS animation starts over when its host
  // shows, so the show is a still paint, and a glide painted while hidden never plays.
  if (W <= 0) st.sawWidth = false;
  else if (!st.sawWidth) {
    st.sawWidth = true;
    still = true;
  }
  const narrow = typeof o.narrow === 'boolean' ? o.narrow : st.narrow;
  // The labels first: they are what is measured. A name that changed under the same steps (a plan's title arriving
  // on its stop) is read again: its old width would keep the names on where they no longer fit.
  let renamed = false;
  steps.forEach((s, i) => {
    if (setText(sk.lbs[i], s.label)) renamed = true;
    setText(sk.nms[i], s.label);
  });
  if (renamed) st.measured = null;
  if (W > 0 && !st.measured) st.measured = measure(sk, line, typeof o.textWidth === 'function' ? o.textWidth : null);
  const cur = line.full ? -1 : line.cur;
  const bubble = cur >= 0 ? steps[cur] : null;
  if (W > 0 || !st.layout) {
    st.layout = layoutRunLine({ n, W, narrow, nameW: st.measured ? st.measured.nameW : steps.map(() => Infinity),
      nmW: st.measured ? st.measured.nmW : steps.map(() => 0), cur, parked: line.parked, arrow: line.arrow,
      tasks: bubble && bubble.tasks ? bubble.tasks.total : 0 });
  }
  const layout = st.layout;
  // The classes for this change, when the snapshot changed (a still paint drops the motion); the layout's and the
  // steps' own classes on every paint, the write cache keeping an equal frame silent.
  const snap = snapOf(line);
  if (still || !sameSnap(st.snap, snap)) {
    const change = lineClasses(still ? null : st.snap, line, layout);
    st.motion = change.pill.map(motionOf);
    if (change.glide) {
      const d = `calc(100cqi * ${change.glide.k} / ${n})`;
      setStyle(sk.pills[change.glide.from], '--rl-d', d);
      setStyle(sk.pills[change.glide.to], '--rl-d', d);
    }
  }
  st.snap = snap;
  const k = lineClasses(null, line, layout);
  st.pillCls = k.pill;
  if (still) {
    const tok = (st.stillTok += 1);
    st.still = true;
    twoFrames(doc.defaultView, () => {
      if (st.stillTok !== tok) return;
      st.still = false;
      setClass(st.sk.rl, 'rl');
    });
  }

  setClass(sk.rl, st.still ? 'rl is-still' : 'rl');
  setAttr(sk.rl, 'data-tone', line.tone);
  setAttr(sk.rl, 'data-names', layout.names ? '1' : '0');
  setAttr(sk.rl, 'data-dense', String(layout.dense));
  setStyle(sk.zone, 'height', `${layout.zoneH}px`);
  const ink = line.full ? 100 : cur >= 0 ? xOf(cur, n) : 0;
  const maxP = Math.max(-1, ...line.parked.map((p) => p.j));
  setStyle(sk.ink, 'width', pct(ink));
  setStyle(sk.soft, 'width', pct(Math.max(ink, maxP >= 0 ? xOf(maxP, n) : 0)));
  setStyle(sk.knob, 'left', pct(ink));
  setClass(sk.knob, k.knobGone ? 'rl-knob is-gone' : 'rl-knob');
  setClass(sk.arrow, k.arrowOn ? 'rl-arrow is-on' : 'rl-arrow');
  if (line.arrow) {
    // Written only while the arrow shows, so it retracts where it stood.
    setStyle(sk.arrow, 'left', `calc(${pct(xOf(line.arrow.t, n))} - 0.75px)`);
    setStyle(sk.arrow, 'width', pct(xOf(line.arrow.j, n) - xOf(line.arrow.t, n)));
  }
  steps.forEach((s, i) => {
    setClass(sk.dots[i], k.dot[i]);
    setClass(sk.names[i], k.name[i]);
    setClass(sk.pills[i], k.pill[i] + (st.motion[i] || ''));
    setAttr(sk.hits[i], 'title', s.text);
    setAttr(sk.pills[i], 'title', s.text);
    setClass(sk.avas[i], `rl-ava ${famClass(s)}`);
    setHtml(sk.avas[i], avaSvg(s));
    const strip = i === cur && s.tasks && s.tasks.total >= 2;
    setHidden(sk.strips[i], !strip);
    if (strip) paintStrip(doc, sk.strips[i], s.tasks, layout);
    const chip = i === cur && line.chip;
    setHidden(sk.rcs[i], !chip);
    if (chip) {
      setClass(sk.rcs[i], line.chip.last ? 'rl-rc is-last' : 'rl-rc');
      setText(sk.rns[i], line.chip.last ? `${line.chip.n} · last` : String(line.chip.n));
    }
    setText(sk.lis[i], s.text);
    setAttr(sk.lis[i], 'aria-current', i === cur ? 'step' : null);
  });
  paintFoot(sk, line, layout.names);
  // The sentence, when what it is about changed (a task finishing is not); an equal text is not written again.
  if (line.sayKey !== st.sayKey) {
    st.sayKey = line.sayKey;
    setText(sk.say, String(line.say || ''));
  }
  st.line = line;
}
