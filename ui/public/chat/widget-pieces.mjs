// ui/public/chat/widget-pieces.mjs — the picture a chat-written widget row can carry (chat flow plan C20, D21), drawn as
// the card's figure (the square card of the redesign, 2026-12-09): cells (the count of the done ones over one tall cell
// per item, the run card's .chat-cells), a ring (done of total, an inline svg, the count inside it), changes (lines
// added over lines removed, a two-part bar, the files under it) or a clock (time since, or until, in the card's largest
// type). It paints a view row's `piece` (src/shared/chat-widgets/view.mjs) into
// the row's piece box and nothing else: the label and a cells row's value stay on the row's own line (widget-card.mjs).
// A repaint writes only what changed, so the nodes stay. Clocks tick here, once a second, on one timer this module owns:
// the column (widgets-column.mjs) has no timer. A clock on a hidden page or card is not painted; a removed one is dropped,
// and the timer stops with the last clock.
import { clockWords } from './run-card-view.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** The pieces this module paints (the checker's PIECE_KEYS, src/shared/chat-widgets/check.mjs). */
export const PIECE_KINDS = Object.freeze(['cells', 'ring', 'changes', 'clock']);
const KINDS = new Set(PIECE_KINDS);
/** The ring's box and radius (the canvas's: 168px, r 67; its 9px stroke is the stylesheet's). */
const RING_SIZE = 168;
const RING_R = 67;
const RING_C = 2 * Math.PI * RING_R;
/** The ring's inner width a long count is held to (the circle's 125px inside the stroke, less a margin). */
const RING_TEXT_MAX = 108;
/** A clock's words past this length (`1h 12m`) take the smaller of its two sizes. */
const CLOCK_FIT_MAX = 5;
const TICK_MS = 1000;
/** The minus sign a count of removed lines takes (the run card's change line writes it too). */
export const MINUS = '−';

/** host → { kind, parts, piece }: the nodes this module built in a piece box, and what they show. */
const hosts = new WeakMap();
/** The piece boxes that show a clock. */
const clocks = new Set();
let timer = null;

function make(doc, tag, cls, text) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function svg(doc, tag, attrs) {
  const n = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function setText(n, text) {
  const t = String(text ?? '');
  if (n.textContent !== t) n.textContent = t;
}
function setAttr(n, name, value) {
  if (n.getAttribute(name) !== value) n.setAttribute(name, value);
}
function setHidden(n, on) {
  if (n.hidden !== on) n.hidden = on;
}
/** A count with its thousands grouped: `1,204` (the run card's change line writes its numbers so too). */
export const grouped = (n) => Number(n).toLocaleString('en-US');

/**
 * What a clock piece reads at `now`: the time since, or the time left until (counted down to the second it is due, then
 * `0:00`), in the run card's words (C12: `m:ss` under an hour, then `1h 12m`). '' for no clock or a time that is not one.
 * @param {{ kind: 'clock', since?: string, until?: string }|null} piece
 * @param {number} [now]
 * @returns {string}
 */
export function clockText(piece, now = Date.now()) {
  if (!piece || piece.kind !== 'clock') return '';
  if (typeof piece.since === 'string') {
    const at = Date.parse(piece.since);
    return Number.isFinite(at) ? clockWords({ ms: 0, since: at }, { now }) : '';
  }
  const at = typeof piece.until === 'string' ? Date.parse(piece.until) : NaN;
  if (!Number.isFinite(at)) return '';
  const left = Math.max(0, at - now);
  return clockWords({ ms: Math.ceil(left / 1000) * 1000, since: null }, { now });
}

// ---- cells ----

function buildCells(doc) {
  // The count is the cells' own name written large; the cells carry the name, so the count is not read twice.
  const figure = make(doc, 'span', 'chat-piece-figure');
  figure.setAttribute('aria-hidden', 'true');
  const num = make(doc, 'span', 'chat-piece-num');
  const of = make(doc, 'span', 'chat-piece-of');
  figure.append(num, of);
  const box = make(doc, 'span', 'chat-cells');
  box.setAttribute('role', 'img');
  return { nodes: [figure, box], box, num, of };
}
function cellsName(cells) {
  const n = (s) => cells.filter((c) => c === s).length;
  const work = n('work');
  const failed = n('failed');
  return `${n('done')} of ${cells.length} done${work ? `, ${work} working` : ''}${failed ? `, ${failed} failed` : ''}`;
}
function paintCells(doc, { box, num, of }, piece) {
  const cells = Array.isArray(piece.cells) ? piece.cells : [];
  setText(num, String(cells.filter((c) => c === 'done').length));
  setText(of, `/${cells.length}`);
  while (box.children.length > cells.length) box.lastElementChild.remove();
  while (box.children.length < cells.length) box.append(make(doc, 'span', 'chat-cell'));
  cells.forEach((c, i) => setAttr(box.children[i], 'data-state', String(c)));
  setAttr(box, 'aria-label', cellsName(cells));
}

// ---- ring ----

function buildRing(doc) {
  const mid = String(RING_SIZE / 2);
  const ring = svg(doc, 'svg', { class: 'chat-piece-ring', width: String(RING_SIZE), height: String(RING_SIZE),
    viewBox: `0 0 ${RING_SIZE} ${RING_SIZE}`, role: 'img' });
  const trk = svg(doc, 'circle', { class: 'trk', cx: mid, cy: mid, r: String(RING_R) });
  const arc = svg(doc, 'circle', { class: 'arc', cx: mid, cy: mid, r: String(RING_R), transform: `rotate(-90 ${mid} ${mid})` });
  const text = svg(doc, 'text', { x: mid, y: mid, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
  ring.append(trk, arc, text);
  return { nodes: [ring], ring, arc, text };
}
function paintRing(doc, { ring, arc, text }, piece) {
  const done = Number(piece.done) || 0;
  const total = Number(piece.total) || 0;
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  setAttr(ring, 'aria-label', `${done} of ${total}`);
  setAttr(arc, 'stroke-dasharray', `${(ratio * RING_C).toFixed(2)} ${RING_C.toFixed(2)}`);
  // Nothing done draws no arc: a round cap on a zero-length dash would still draw a dot.
  setAttr(arc, 'visibility', ratio > 0 ? 'visible' : 'hidden');
  const words = `${done}/${total}`;
  setText(text, words);
  // The size steps down with the count's length (32, 22, then 18px); the longest is also held inside the ring.
  const fit = words.length <= 5 ? 'l' : words.length <= 7 ? 'm' : 's';
  setAttr(text, 'data-fit', fit);
  if (fit === 's') {
    setAttr(text, 'textLength', String(RING_TEXT_MAX));
    setAttr(text, 'lengthAdjust', 'spacingAndGlyphs');
  } else {
    if (text.hasAttribute('textLength')) text.removeAttribute('textLength');
    if (text.hasAttribute('lengthAdjust')) text.removeAttribute('lengthAdjust');
  }
}

// ---- changes ----

function buildChanges(doc) {
  // Added over removed, each on its own line; the bar; then the files.
  const nums = make(doc, 'span', 'chat-piece-nums');
  const add = make(doc, 'span', 'chat-piece-add');
  const del = make(doc, 'span', 'chat-piece-del');
  nums.append(add, del);
  const bar = make(doc, 'span', 'chat-piece-bar');
  bar.setAttribute('aria-hidden', 'true');
  const barAdd = make(doc, 'span', 'chat-piece-bar-add');
  const barDel = make(doc, 'span', 'chat-piece-bar-del');
  bar.append(barAdd, barDel);
  const files = make(doc, 'span', 'chat-piece-files');
  return { nodes: [nums, bar, files], add, del, files, bar, barAdd, barDel };
}
function paintChanges(doc, p, piece) {
  const added = Number(piece.added) || 0;
  const removed = Number(piece.removed) || 0;
  setText(p.add, `+${grouped(added)}`);
  setText(p.del, `${MINUS}${grouped(removed)}`);
  const files = Number.isSafeInteger(piece.files) && piece.files >= 0 ? piece.files : null;
  setText(p.files, files === null ? '' : `${grouped(files)} ${files === 1 ? 'file' : 'files'}`);
  setHidden(p.files, files === null);
  // The bar's two parts in the same proportion as the numbers; a part with nothing in it is not drawn.
  if (p.barAdd.style.flexGrow !== String(added)) p.barAdd.style.flexGrow = String(added);
  if (p.barDel.style.flexGrow !== String(removed)) p.barDel.style.flexGrow = String(removed);
  setHidden(p.barAdd, added === 0);
  setHidden(p.barDel, removed === 0);
  const empty = added === 0 && removed === 0;
  if (empty !== p.bar.hasAttribute('data-empty')) p.bar.toggleAttribute('data-empty', empty);
}

// ---- clock ----

function buildClock(doc) {
  const time = make(doc, 'span', 'chat-piece-clock');
  time.setAttribute('role', 'timer');
  return { nodes: [time], time };
}
/** The clock's words, and the size they take: `38:12` the largest, `1h 12m` one step down so it stays on one line. */
function setClock(time, words) {
  setText(time, words);
  setAttr(time, 'data-fit', words.length <= CLOCK_FIT_MAX ? 'l' : 'm');
}
function paintClock(doc, { time }, piece) {
  setClock(time, clockText(piece));
}

const BUILD = { cells: buildCells, ring: buildRing, changes: buildChanges, clock: buildClock };
const PAINT = { cells: paintCells, ring: paintRing, changes: paintChanges, clock: paintClock };

// ---- the clocks' one timer ----

const hiddenNow = (el) => !!el.closest('.hidden, [hidden]');

function tick() {
  const now = Date.now();
  for (const el of clocks) {
    const st = hosts.get(el);
    if (!st || st.kind !== 'clock' || !el.isConnected) { clocks.delete(el); continue; }
    if (!hiddenNow(el)) setClock(st.parts.time, clockText(st.piece, now));
  }
  if (!clocks.size) stopTick();
}
function startTick() {
  if (timer !== null) return;
  timer = setInterval(tick, TICK_MS);
  // In node (the tests) the timer keeps no process alive; a browser's timer id has no unref.
  if (timer && typeof timer.unref === 'function') timer.unref();
}
function stopTick() {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}
function untrack(el) {
  if (clocks.delete(el) && !clocks.size) stopTick();
}

/**
 * Paint a view row's piece into its box, in place: the same kind keeps its nodes, another kind replaces them, no piece
 * (or one this module does not know) empties the box.
 * @param {Document} doc
 * @param {HTMLElement} el  the row's piece box (a span: a row that opens something is a button)
 * @param {null|{ kind: 'cells'|'ring'|'changes'|'clock' }} piece
 * @returns {HTMLElement} el
 */
export function paintPiece(doc, el, piece) {
  if (!el) return el;
  const kind = piece && typeof piece === 'object' && KINDS.has(piece.kind) ? piece.kind : null;
  let st = hosts.get(el);
  if (!kind) {
    if (st) hosts.delete(el);
    if (el.firstChild) el.replaceChildren();
    untrack(el);
    return el;
  }
  if (!st || st.kind !== kind) {
    st = { kind, parts: BUILD[kind](doc), piece };
    hosts.set(el, st);
    el.replaceChildren(...st.parts.nodes);
  }
  st.piece = piece;
  PAINT[kind](doc, st.parts, piece);
  if (kind === 'clock') {
    clocks.add(el);
    startTick();
  } else untrack(el);
  return el;
}
