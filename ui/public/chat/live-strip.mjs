// ui/public/chat/live-strip.mjs — the runs at work where the widget column has no room (chat flow plan C19, D22), and the
// chat head's live label. The strip: one row per followed run that has not ended, three at most, then "+N more"; a row is
// one button (the run's agent, its title, its word and step, who works on what, its cells or its round, its time) that the
// column opens the sheet with. The label: `{n} run(s) need you`, else `{n} run(s) starting`, else `{n} run(s) · {a}
// agent(s) working`, with the status dot; hidden when nothing is live, never a control. Both paint RunCards
// (src/shared/run-card.mjs) the column already holds: no network, no timer. A repaint writes only what changed and keeps
// each row's button (keyed by its follow), so the focus stays.
import { paintStatusDot } from '../status-dot.mjs';
import { clockWords } from './run-card-view.mjs';
import { USER_AGENT_ICON } from '../graph/view.mjs';
import { RUN_STATES } from '../../../src/shared/run-model.mjs';
import { sanitizeIcon } from '../../../src/shared/graph/manifest.mjs';

/** The most rows the strip shows; the rest are "+N more". */
export const STRIP_MAX = 3;

/** The RunCard states of a run that has ended (its follow may not say so yet). */
const ENDED = new Set(['ready', 'done', 'in-review', 'merged', 'failed', 'stopped']);
/** The step colours an avatar restates (`.chat-run-ava.h-<fam>`). */
const FAMILIES = new Set(['flow', 'violet', 'blue', 'green', 'red', 'peach', 'amber', 'teal', 'pink', 'indigo', 'lime', 'cocoa',
  'slate']);
/** A task cell's state → a cell's: a step's tasks. */
const TASK_CELL = Object.freeze({ done: 'done', now: 'work', fail: 'failed' });
/** The label's dot, by what it says. */
const HEAD_DOT = Object.freeze({
  'needs-you': { ...RUN_STATES['needs-you'], symbol: null, state: 'needs-you' },
  starting: { ...RUN_STATES.starting, state: 'starting' },
  working: { ...RUN_STATES.working, state: 'working' },
});

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const plural = (n, one, many) => (n === 1 ? one : many);
const avaSvg = (glyph) => '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
  + `${sanitizeIcon(glyph) || USER_AGENT_ICON}</svg>`;

/** strip element → { rows: Map key → row nodes, more } */
const strips = new WeakMap();
/** label element → { dot, text, kind } */
const labels = new WeakMap();

function make(doc, tag, cls, parent) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (parent) parent.append(n);
  return n;
}
function setText(n, text) { const t = String(text ?? ''); if (n.textContent !== t) n.textContent = t; }
function setAttr(n, name, value) {
  if (value == null) { if (n.hasAttribute(name)) n.removeAttribute(name); } else if (n.getAttribute(name) !== String(value)) n.setAttribute(name, String(value));
}
function setHidden(n, hidden) { if (n.hidden !== !!hidden) n.hidden = !!hidden; }

/**
 * Whether a follow is at work: it has not ended, and its card (when known) says so too.
 * @param {{ended?:boolean}} follow
 * @param {object|null} card
 */
export function isLive(follow, card) {
  return isObj(follow) && !follow.ended && !(isObj(card) && ENDED.has(card.state));
}

/** The row's second line and its name's middle: `{word} {sub}`, then ` · {agent}: {doing}`. */
function wordsOf(card) {
  const c = isObj(card) ? card : {};
  const head = [str(c.word), str(c.sub)].filter(Boolean).join(' ');
  const a = Array.isArray(c.agents) && isObj(c.agents[0]) ? c.agents[0] : null;
  const who = a && str(a.name) ? `${str(a.name)}: ${str(a.doing) || 'Working'}` : '';
  return { head, line: [head, who].filter(Boolean).join(' · ') };
}

/** The cells a row shows: the working step's tasks; null with a round chip or none. */
function cellsOf(card) {
  const line = isObj(card) && isObj(card.line) ? card.line : null;
  if (!line || (isObj(line.chip) && Number(line.chip.n) >= 2)) return null;
  const steps = Array.isArray(line.steps) ? line.steps.filter(isObj) : [];
  const cur = Number.isInteger(line.cur) && line.cur >= 0 ? steps[line.cur] : null;
  const cells = cur && isObj(cur.tasks) && Array.isArray(cur.tasks.cells) ? cur.tasks.cells : null;
  return cells && cells.length ? cells.map((s) => TASK_CELL[s] || 'todo') : null;
}

/** The round chip's number: the line's chip, 2 or more. */
function roundOf(card) {
  const chip = isObj(card) && isObj(card.line) && isObj(card.line.chip) ? card.line.chip : null;
  const n = chip ? Number(chip.n) : 0;
  return Number.isFinite(n) && n >= 2 ? n : 0;
}

function buildRow(doc, onPress) {
  const btn = make(doc, 'button', 'row-btn chat-live-row');
  btn.type = 'button';
  const ava = make(doc, 'span', 'chat-run-ava', btn);
  ava.setAttribute('aria-hidden', 'true');
  const words = make(doc, 'span', 'chat-live-words', btn);
  const title = make(doc, 'b', 'chat-live-title', words);
  const doing = make(doc, 'span', 'chat-live-doing', words);
  const time = make(doc, 'span', 'chat-live-time', btn);
  const row = { btn, ava, title, doing, time, cells: null, round: null, fam: null, glyph: null, key: null };
  btn.addEventListener('click', () => { if (typeof row.onPress === 'function') row.onPress(row.key, btn); });
  row.onPress = onPress;
  return row;
}

function paintAva(row, card) {
  const a = isObj(card) && Array.isArray(card.agents) && isObj(card.agents[0]) ? card.agents[0] : null;
  const fam = a && FAMILIES.has(a.fam) ? a.fam : 'slate';
  if (row.fam !== fam) {
    if (row.fam) row.ava.classList.remove(`h-${row.fam}`);
    row.ava.classList.add(`h-${fam}`);
    row.fam = fam;
  }
  const glyph = a ? str(a.icon) : '';
  if (row.glyph !== glyph) { row.glyph = glyph; row.ava.innerHTML = avaSvg(glyph); }
}

/** The cells or the round chip, between the words and the time (one of them, or neither). */
function paintTrail(doc, row, card) {
  const cells = cellsOf(card);
  const round = cells ? 0 : roundOf(card);
  if (cells) {
    if (!row.cells) { row.cells = make(doc, 'span', 'chat-cells'); row.cells.setAttribute('role', 'img'); }
    if (row.cells.parentNode !== row.btn) row.btn.insertBefore(row.cells, row.time);
    while (row.cells.children.length > cells.length) row.cells.lastElementChild.remove();
    while (row.cells.children.length < cells.length) make(doc, 'span', 'chat-cell', row.cells);
    cells.forEach((s, i) => setAttr(row.cells.children[i], 'data-state', s));
    const done = cells.filter((s) => s === 'done').length;
    setAttr(row.cells, 'aria-label', `${done} of ${cells.length} tasks done`);
  } else if (row.cells && row.cells.parentNode) row.cells.remove();
  if (round) {
    if (!row.round) row.round = make(doc, 'span', 'chat-live-round');
    if (row.round.parentNode !== row.btn) row.btn.insertBefore(row.round, row.time);
    setText(row.round, `round ${round}`);
  } else if (row.round && row.round.parentNode) row.round.remove();
}

/**
 * Paint the strip's rows into `el` (its role and name are the host's). Idempotent: an equal paint writes nothing.
 * @param {Document} doc
 * @param {HTMLElement} el
 * @param {Array<{key:string, title:string, card:object|null}>} rows the live follows, in order
 * @param {{now?:number, onPress?:(key:string, button:HTMLElement) => void}} [opts]
 */
export function paintLiveStrip(doc, el, rows, { now = Date.now(), onPress = null } = {}) {
  let st = strips.get(el);
  if (!st) { st = { rows: new Map(), more: null }; strips.set(el, st); }
  const list = (Array.isArray(rows) ? rows : []).filter((r) => isObj(r) && typeof r.key === 'string' && r.key);
  const shown = list.slice(0, STRIP_MAX);
  const keep = new Set(shown.map((r) => r.key));
  for (const [key, row] of st.rows) if (!keep.has(key)) { row.btn.remove(); st.rows.delete(key); }
  const order = [];
  for (const r of shown) {
    let row = st.rows.get(r.key);
    if (!row) { row = buildRow(doc, onPress); st.rows.set(r.key, row); }
    row.key = r.key;
    row.onPress = onPress;
    const title = str(r.title) || 'Run';
    const { head, line } = wordsOf(r.card);
    setAttr(row.btn, 'data-key', r.key);
    setAttr(row.btn, 'aria-label', `${title}${head ? `, ${head}` : ''}, open its card`);
    paintAva(row, r.card);
    setText(row.title, title);
    setText(row.doing, line);
    setHidden(row.doing, !line);
    paintTrail(doc, row, r.card);
    const clock = isObj(r.card) ? r.card.clock : null;
    setText(row.time, clockWords(clock, { now }));
    setHidden(row.time, !clock);
    order.push(row.btn);
  }
  placeInOrder(el, order, doc.activeElement);
  const extra = list.length - shown.length;
  if (extra > 0) {
    if (!st.more) st.more = make(doc, 'span', 'chat-live-more');
    setText(st.more, `+${extra} more`);
    if (st.more.parentNode !== el || el.lastElementChild !== st.more) el.append(st.more);
  } else if (st.more && st.more.parentNode) st.more.remove();
}

/**
 * Put `order` first in `el`, in that order, never moving `focused` (a moved node loses the focus): the rows before it go
 * in before it, the rows after it after it.
 */
function placeInOrder(el, order, focused) {
  const pin = order.indexOf(focused);
  if (pin < 0) {
    let prev = null;
    for (const n of order) {
      const at = prev ? prev.nextSibling : el.firstChild;
      if (at !== n) el.insertBefore(n, at);
      prev = n;
    }
    return;
  }
  // Before the pin, from the nearest back: each row goes in before the row after it in `order`.
  for (let i = pin - 1; i >= 0; i -= 1) if (order[i].nextSibling !== order[i + 1]) el.insertBefore(order[i], order[i + 1]);
  let prev = focused;
  for (const n of order.slice(pin + 1)) {
    if (prev.nextSibling !== n) el.insertBefore(n, prev.nextSibling);
    prev = n;
  }
}

/** Empty a strip this module painted. */
export function clearLiveStrip(el) {
  if (!el) return;
  strips.delete(el);
  el.replaceChildren();
}

/**
 * The head's words, first match, over the follows that are live (isLive): a follow with no card yet is starting.
 * @param {Array<{follow:object, card:object|null}>} entries
 * @returns {{kind:'needs-you'|'starting'|'working', text:string}|null}
 */
export function headLiveOf(entries) {
  const cards = (Array.isArray(entries) ? entries : []).filter((e) => isObj(e) && isLive(e.follow, e.card)).map((e) => e.card);
  if (!cards.length) return null;
  const stateOf = (c) => (isObj(c) ? str(c.state) : 'starting');
  const needs = cards.filter((c) => stateOf(c) === 'needs-you').length;
  if (needs) return { kind: 'needs-you', text: `${needs} ${plural(needs, 'run needs', 'runs need')} you` };
  const starting = cards.filter((c) => stateOf(c) === 'starting').length;
  if (starting) return { kind: 'starting', text: `${starting} ${plural(starting, 'run', 'runs')} starting` };
  const agents = cards.reduce((n, c) => n + (isObj(c) && Number.isFinite(c.agentCount) && c.agentCount > 0 ? c.agentCount : 0), 0);
  return { kind: 'working', text: `${cards.length} ${plural(cards.length, 'run', 'runs')} · ${agents} ${plural(agents, 'agent', 'agents')} working` };
}

/**
 * Paint the head's label: the dot and the words, or hidden. Idempotent.
 * @param {Document} doc
 * @param {HTMLElement} el `span.chat-head-live`
 * @param {{kind:string, text:string}|null} head headLiveOf's answer
 */
export function paintHeadLive(doc, el, head) {
  if (!el) return;
  let st = labels.get(el);
  if (!head) { setHidden(el, true); return; }
  if (!st) {
    const dot = make(doc, 'span', 'status-dot');
    const text = make(doc, 'span', 'chat-head-live-text');
    el.replaceChildren(dot, text);
    st = { dot, text, kind: null };
    labels.set(el, st);
  }
  if (st.kind !== head.kind && Object.hasOwn(HEAD_DOT, head.kind)) {
    st.kind = head.kind;
    paintStatusDot(st.dot, HEAD_DOT[head.kind]);
    // The words say it: the dot is never named (a Needs you dot names itself by default).
    st.dot.removeAttribute('role');
    st.dot.removeAttribute('aria-label');
    st.dot.setAttribute('aria-hidden', 'true');
  }
  setText(st.text, head.text);
  setHidden(el, false);
}

/** Empty a label this module painted. */
export function clearHeadLive(el) {
  if (!el) return;
  labels.delete(el);
  el.replaceChildren();
  el.hidden = true;
}
