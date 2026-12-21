// ui/public/chat/run-card-view.mjs — a followed run's card beside the chat (chat flow plan C12, D11; the square card of
// the redesign, 2026-12-09; the tighter card, 2026-12-11): it paints a RunCard of src/shared/run-card.mjs and nothing
// else: no network, no panel. The top row is the run's name (the card's heading and its fold button) and the clock; then
// one state line (the state's word in the card's large type and, on its baseline, a quiet detail), one facts line (the
// pull request's ref and an ended run's size of change), what the run waits on, the run page's own status line
// (paintRunLine), the checks, who works on what, the newest file the run wrote as a quiet row and, at the card's foot, its
// actions as full buttons. Folded, the card is one row:
// the state's mark, the name and the state's short word. A repaint writes only what changed (a MutationObserver sees
// nothing on an equal paint), so the focus and the line's motion stay. Every text goes in through textContent.
import { paintStatusDot, DONE_CHECK } from '../status-dot.mjs';
import { icon } from '../icons.mjs';
import { paintRunLine } from '../run-line.mjs';
import { RUN_STATES } from '../../../src/shared/run-model.mjs';
import { MINUS, grouped } from './widget-pieces.mjs';
import { splitBranchTail } from '../../../src/shared/run-card-words.mjs';

/** At most this many agent rows (RunCard.agents holds at most 2). */
const AGENT_ROWS = 2;
/** The RunCard states of a run that has ended: its clock reads `31m 02s`, a working one's `m:ss`. */
const ENDED = new Set(['ready', 'done', 'in-review', 'merged', 'failed', 'stopped']);
/** The RunCard states of a run that ended well: the folded card's mark is the check. */
const ENDED_WELL = new Set(['ready', 'done', 'in-review', 'merged']);
/** The word's ink, by the head's state (C12): the accent while it asks; `done` and `failed` name the state for a test
 *  or a rule, in the card's own ink. */
const WORD_TONE = Object.freeze({ 'needs-you': 'ask', ready: 'done', done: 'done', 'in-review': 'done', merged: 'done', failed: 'failed' });
/** The result's actions that are Advanced, as Create PR is today. */
const ADVANCED_ACTS = new Set(['create-pr', 'fix-conflicts']);
/** What may follow the state's short word in its headline and go to the quiet detail: "Merged" + "into main". */
const SPLIT_REST = /^(into|at|with) /;

/** el → { parts, card, handlers, opts, last }: the nodes this module built, what its listeners answer with, and the
 *  values last written where a write would queue a record even when equal (the dot, the line). */
const cards = new WeakMap();
/** Each card's own number, for the id of its short word. */
let idSeq = 0;

function make(doc, tag, cls, parent) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (parent) parent.append(n);
  return n;
}
function setText(n, text) {
  const t = String(text ?? '');
  if (n.textContent !== t) n.textContent = t;
}
function setAttr(n, name, value) {
  if (value == null) {
    if (n.hasAttribute(name)) n.removeAttribute(name);
  } else if (n.getAttribute(name) !== String(value)) n.setAttribute(name, String(value));
}
function setHidden(n, hidden) {
  if (n.hidden !== !!hidden) n.hidden = !!hidden;
}
function setClass(n, cls, on) {
  if (n.classList.contains(cls) !== !!on) n.classList.toggle(cls, !!on);
}

const pad = (n) => String(n).padStart(2, '0');
/**
 * A clock's words: `m:ss` under an hour, then `1h 12m`; a finished run `31m 02s` (`42s` under a minute).
 * @param {{ms:number, since:number|null}|null} clock
 * @param {{now?:number, ended?:boolean}} [opts]
 * @returns {string}
 */
export function clockWords(clock, { now = Date.now(), ended = false } = {}) {
  if (!clock || typeof clock !== 'object') return '';
  const base = Number.isFinite(clock.ms) && clock.ms > 0 ? clock.ms : 0;
  const run = Number.isFinite(clock.since) && Number.isFinite(now) ? Math.max(0, now - clock.since) : 0;
  const s = Math.floor((base + run) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (ended) return m > 0 ? `${m}m ${pad(s % 60)}s` : `${s % 60}s`;
  return `${m}:${pad(s % 60)}`;
}

/** The folded card's mark for a RunCard state: the check for a run that ended well, else the state's own dot; null
 *  for none. The short word stands beside it, so it is never named. */
function dotOf(state) {
  if (ENDED_WELL.has(state)) return { ...DONE_CHECK, state };
  return Object.hasOwn(RUN_STATES, state) ? { ...RUN_STATES[state], state } : null;
}
/** The state's short word, for the folded card: `Ready`, `Needs you`, `Failed`. */
const shortWord = (state) => (state === 'done' ? 'Done' : Object.hasOwn(RUN_STATES, state) ? RUN_STATES[state].word : '');

function build(doc) {
  const el = make(doc, 'section', 'chat-run-card');
  // The top row: the run's name is the card's heading and its fold button; the clock at the right.
  const top = make(doc, 'div', 'chat-run-top', el);
  const h = make(doc, 'h3', 'chat-run-title', top);
  const fold = make(doc, 'button', 'chat-run-fold', h);
  fold.type = 'button';
  const mark = make(doc, 'span', 'chat-run-mark', fold);
  mark.setAttribute('aria-hidden', 'true');
  const dot = make(doc, 'span', 'status-dot', mark);
  const name = make(doc, 'span', 'chat-run-name', fold);
  // The button's name is "Fold {title}" / "Unfold {title}", which stands in for its content: the short word is its
  // description, so a screen reader still hears the state of a folded card (Ready, Needs you, Failed).
  const short = make(doc, 'span', 'chat-run-short', fold);
  short.id = `crc-${++idSeq}-s`;
  fold.setAttribute('aria-describedby', short.id);
  // A folded card whose fold hides cards: how many, before the arrow (the button's name says it in words).
  const hides = make(doc, 'span', 'chat-run-hides', fold);
  hides.setAttribute('aria-hidden', 'true');
  fold.append(icon(doc, 'chevron-down', 14, 'ic chat-run-chev'));
  const time = make(doc, 'span', 'chat-run-time', top);
  // One state line: the state's word in the large type and, on its baseline, the quiet detail (it gives way).
  const stateLine = make(doc, 'p', 'chat-run-state', el);
  const word = make(doc, 'span', 'chat-run-word', stateLine);
  const sub = make(doc, 'span', 'chat-run-sub', stateLine);
  // The facts line: the pull request's ref and an ended run's size of change; its label says it in words (the line's
  // "−" and "·" are no words).
  const change = make(doc, 'p', 'chat-run-change', el);
  change.setAttribute('role', 'img');
  // What the run waits on stands above the line (board 3, "Failed": the state, the wait, the line, the button).
  const wait = make(doc, 'div', 'chat-run-wait', el);
  const waitDot = make(doc, 'span', 'chat-run-wait-dot', wait);
  waitDot.setAttribute('aria-hidden', 'true');
  const waitWords = make(doc, 'div', 'chat-run-wait-words', wait);
  const waitTitle = make(doc, 'b', 'chat-run-wait-title', waitWords);
  const waitText = make(doc, 'span', 'chat-run-wait-text', waitWords);
  const line = make(doc, 'div', 'chat-run-line', el);
  const strip = make(doc, 'div', 'chat-run-strip', el);
  const cells = make(doc, 'div', 'chat-cells', strip);
  const stripNote = make(doc, 'div', 'chat-run-strip-note', strip);
  // The foot: who works, the file and the actions, held at the card's lower edge.
  const foot = make(doc, 'div', 'chat-run-foot', el);
  const agents = [];
  for (let i = 0; i < AGENT_ROWS; i += 1) {
    const row = make(doc, 'div', 'chat-run-agent', foot);
    const pip = make(doc, 'span', 'chat-run-agent-dot', row);
    pip.setAttribute('aria-hidden', 'true');
    const words = make(doc, 'span', 'chat-run-agent-words', row);
    const nm = make(doc, 'b', 'chat-run-agent-name', words);
    const doing = make(doc, 'span', 'chat-run-agent-doing', words);
    agents.push({ row, name: nm, doing });
  }
  const more = make(doc, 'div', 'chat-run-more', foot);
  const file = make(doc, 'button', 'row-btn chat-run-file', foot);
  file.type = 'button';
  file.append(icon(doc, 'file', 15, 'ic chat-run-file-ic'));
  // The name on one line that gives way in its middle: the head takes the ellipsis, the tail stays whole.
  const fileName = make(doc, 'span', 'chat-run-file-name', file);
  const fileHead = make(doc, 'span', 'chat-run-file-head', fileName);
  const fileTail = make(doc, 'span', 'chat-run-file-tail', fileName);
  const fileMore = make(doc, 'span', 'chat-run-file-more', file);
  file.append(icon(doc, 'chevron', 14, 'ic chat-run-file-go'));
  // The actions: Open (alone, or beside an Advanced action), the main action, or the pull request's link.
  const acts = make(doc, 'div', 'chat-run-acts', foot);
  const actOpen = make(doc, 'button', 'btn btn-pill btn-soft chat-run-act chat-run-act-open', acts);
  actOpen.type = 'button';
  actOpen.textContent = 'Open';
  const actMain = make(doc, 'button', 'btn btn-primary btn-pill btn-accent chat-run-act chat-run-act-main', acts);
  actMain.type = 'button';
  const actLabel = make(doc, 'span', 'chat-run-act-label', actMain);
  const actGo = make(doc, 'span', 'chat-run-act-go', actMain);
  actGo.setAttribute('aria-hidden', 'true');
  actGo.append(icon(doc, 'arrow-up', 14));
  const actLink = make(doc, 'a', 'btn btn-pill btn-soft chat-run-act chat-run-act-link', acts);
  actLink.target = '_blank';
  actLink.rel = 'noopener noreferrer';
  const actLinkLabel = make(doc, 'span', 'chat-run-act-label', actLink);
  actLink.append(icon(doc, 'external', 14));
  return {
    el,
    parts: { fold, mark, dot, name, short, hides, time, stateLine, word, sub, change, line, strip, cells, stripNote, wait, waitDot, waitTitle,
      waitText, foot, agents, more, file, fileName, fileHead, fileTail, fileMore, acts, actOpen, actMain, actLabel, actGo, actLink,
      actLinkLabel },
  };
}

/** Calls the handler `name` of the card's current paint, when it has one. */
function call(el, name, ...args) {
  const st = cards.get(el);
  const fn = st && st.handlers && st.handlers[name];
  if (typeof fn === 'function') fn(...args);
}

/** What an action id does: Fix conflicts opens the run (C12, D19), as Open does. */
function actHandler(id) {
  if (id === 'answer') return 'answer';
  if (id === 'resume') return 'resume';
  if (id === 'create-pr') return 'createPr';
  return 'open';
}

/** The card's one action: what it waits on has it (Answer, Resume, a failed run's Open), else the result's. */
function actOf(card) {
  const w = card && card.wait && card.wait.act;
  if (w) return w;
  return (card && card.result && card.result.act) || null;
}

function listen(el, p) {
  p.fold.addEventListener('click', () => call(el, 'fold'));
  p.actMain.addEventListener('click', () => {
    const st = cards.get(el);
    const act = st ? actOf(st.card) : null;
    if (act) call(el, actHandler(act.id));
  });
  p.actOpen.addEventListener('click', () => call(el, 'open'));
  p.actLink.addEventListener('click', (ev) => {
    const st = cards.get(el);
    if (!st || typeof st.handlers.viewPr !== 'function') return;   // the link opens the pull request itself
    ev.preventDefault();
    st.handlers.viewPr(p.actLink.getAttribute('href') || '');
  });
  p.file.addEventListener('click', () => {
    const st = cards.get(el);
    const f = st && st.card && st.card.file;
    if (!f) return;
    // The files the card counted go with it, so the viewer can step through them (C8); a card with none: the path alone.
    if (Array.isArray(f.list) && f.list.length) call(el, 'openFile', f.path, f.list);
    else call(el, 'openFile', f.path);
  });
}

/** What the run waits on: a round mark, a title and a line. With the checks' cells the words stand under the cells
 *  instead (`note`), and the block is not drawn. */
function paintWait(doc, p, wait, last, note) {
  setHidden(p.wait, !wait || note);
  if (!wait) return;
  setAttr(p.waitDot, 'data-kind', wait.kind);
  // `?` on the accent while it asks, `!` on ink when it failed, the clock or the pause icon in a ring for the other two.
  const glyph = wait.kind === 'ask' ? 'text:?' : wait.kind === 'failed' ? 'text:!' : wait.kind === 'pause' ? 'icon:pause' : 'icon:schedule';
  if (last.glyph !== glyph) {
    last.glyph = glyph;
    if (glyph.startsWith('text:')) p.waitDot.textContent = glyph.slice(5);
    else p.waitDot.replaceChildren(icon(doc, glyph.slice(5), 12));
  }
  setText(p.waitTitle, wait.title);
  setText(p.waitText, wait.text);
  if (typeof wait.tip === 'string' && wait.tip) p.waitText.title = wait.tip; else p.waitText.removeAttribute('title');
  setHidden(p.waitText, !wait.text);
}

/**
 * The card's state line and facts line, from the model's words (C3): the state's short word stands alone when its
 * headline goes on with "into", "at" or "with" (that rest leads the quiet detail); while the card shows an ask, the word
 * is the short word ("Needs you": the ask block says what is asked). The pull request's ref leaves the detail for the
 * facts line, which then names an ended run's size of change: "PR #1913 · 14 files · +684 −20".
 * @param {object} card the RunCard, or anything
 * @returns {{word:string, detail:string, facts:string, factsLabel:string}}
 */
export function stateWords(card) {
  const c = card && typeof card === 'object' ? card : {};
  const short = typeof c.short === 'string' && c.short ? c.short : shortWord(c.state);
  const w = String(c.word || '');
  let word = w;
  let rest = '';
  if (c.state === 'needs-you' && c.wait && c.wait.kind === 'ask' && short) {
    word = short;
  } else if (short && w.startsWith(`${short} `) && SPLIT_REST.test(w.slice(short.length + 1))) {
    word = short;
    rest = w.slice(short.length + 1);
  }
  const prRef = typeof c.prRef === 'string' ? c.prRef : '';
  const sub = typeof c.sub === 'string' ? c.sub : '';
  const subPart = prRef && sub === prRef ? '' : sub;
  const detail = [rest, subPart].filter(Boolean).join(', ');
  // An ended run's size of change, the numbers written as the changes picture writes them.
  const ch = c.changes && typeof c.changes === 'object' && Number.isFinite(c.changes.files) && c.changes.files > 0 ? c.changes : null;
  let change = '';
  let changeLabel = '';
  if (ch) {
    const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    const [files, added, removed] = [ch.files, n(ch.added), n(ch.removed)];
    const fileWord = `${grouped(files)} ${files === 1 ? 'file' : 'files'}`;
    change = `${fileWord} \u00b7 +${grouped(added)} ${MINUS}${grouped(removed)}`;
    changeLabel = `${fileWord} changed, ${grouped(added)} ${added === 1 ? 'line' : 'lines'} added, ${grouped(removed)} removed`;
  }
  return {
    word,
    detail,
    facts: [prRef, change].filter(Boolean).join(' \u00b7 '),
    factsLabel: [prRef, changeLabel].filter(Boolean).join(', '),
  };
}

function paintAgents(p, card) {
  const list = Array.isArray(card.agents) ? card.agents : [];
  p.agents.forEach((a, i) => {
    const ag = list[i] || null;
    setHidden(a.row, !ag);
    if (!ag) return;
    setClass(a.row, 'is-idle', !!ag.idle);
    setText(a.name, ag.name);
    // One line: the name, a space, what it does (the space is the doing's own, so an empty doing adds none).
    setText(a.doing, ag.doing ? ` ${ag.doing}` : '');
  });
}

/** The actions' row: nothing, Open, the main action (Answer, Resume), an Advanced action beside Open, or the link. */
function paintActs(p, card) {
  const act = actOf(card);
  setHidden(p.acts, !act);
  if (!act) return;
  const isLink = act.id === 'view-pr' && typeof act.href === 'string' && !!act.href;
  const isOpen = !isLink && act.id === 'open';
  const isMain = !isLink && !isOpen;
  const advanced = isMain && ADVANCED_ACTS.has(act.id);
  setAttr(p.acts, 'data-act', isLink ? 'view-pr' : String(act.id || ''));
  setHidden(p.actLink, !isLink);
  if (isLink) {
    setAttr(p.actLink, 'href', act.href);
    setText(p.actLinkLabel, act.label);
  }
  setHidden(p.actMain, !isMain);
  if (isMain) setText(p.actLabel, act.label);
  setAttr(p.actMain, 'data-min-level', advanced ? 'advanced' : null);
  // Answer carries its arrow; no other action does.
  setHidden(p.actGo, !(isMain && act.id === 'answer'));
  // O6: at Simple the row still ends in an action, so Open stands beside an Advanced one.
  setHidden(p.actOpen, !(isOpen || advanced));
}

/**
 * Paint `card` into `el` (built when null). Idempotent: an equal paint writes nothing.
 * @param {Document} doc
 * @param {Element|null} el a card this module built, or null
 * @param {object} card the RunCard (src/shared/run-card.mjs); `{}` while the run's facts have not come: the card is then
 *   its top row alone
 * @param {{answer?:Function, resume?:Function, open?:Function, viewPr?:Function, createPr?:Function,
 *   openFile?:(path:string, list?:object[])=>void, fold?:Function}} handlers `fold`: a press on the card's name;
 *   `openFile` gets the files the card counted as its second argument when it has them
 * @param {{now?:number, width?:number, title?:string, folded?:boolean, hides?:number}} [opts] the clock's now, the
 *   line's width (the column's), the run's title (the card's name), whether the card is folded and how many docked cards
 *   its fold hides now, or would hide (the fold's name says it; a folded card shows `+N`)
 * @returns {Element}
 */
export function paintRunCard(doc, el, card, handlers = {}, opts = {}) {
  let st = el ? cards.get(el) : null;
  if (!st) {
    const built = build(doc);
    el = built.el;
    st = { parts: built.parts, card: null, handlers: {}, last: { state: null, line: undefined, width: undefined, glyph: null } };
    cards.set(el, st);
    listen(el, st.parts);
  }
  const c = card && typeof card === 'object' ? card : {};
  const o = opts && typeof opts === 'object' ? opts : {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const folded = o.folded === true;
  const title = typeof o.title === 'string' ? o.title : '';
  const hides = Number.isInteger(o.hides) && o.hides > 0 ? o.hides : 0;
  // No facts yet: the top row alone, as a folded card is.
  const empty = !c.state && !c.word;
  const small = folded || empty;
  st.card = c;
  st.handlers = handlers && typeof handlers === 'object' ? handlers : {};
  const p = st.parts;
  const last = st.last;

  setAttr(el, 'aria-label', title || c.word || 'Run');
  setAttr(el, 'data-state', c.state || '');
  setAttr(el, 'data-folded', folded ? 'true' : null);
  setAttr(el, 'data-empty', empty ? 'true' : null);

  // The top row: the name (the fold button), the folded card's mark and short word, the clock. The name takes two lines
  // at most: its whole text is its title.
  setText(p.name, title || 'Run');
  setAttr(p.name, 'title', title || 'Run');
  setAttr(p.fold, 'aria-expanded', String(!folded));
  const tail = hides ? ` and its ${hides} ${hides === 1 ? 'card' : 'cards'}` : '';
  setAttr(p.fold, 'aria-label', `${folded ? 'Unfold' : 'Fold'} ${title || 'run'}${tail}`);
  setText(p.hides, hides ? `+${hides}` : '');
  setHidden(p.hides, !folded || !hides);
  // The dot is written only when the state changes: paintStatusDot always writes its class.
  if (last.state !== c.state) {
    last.state = c.state;
    const m = dotOf(c.state);
    if (m) paintStatusDot(p.dot, m);
    else p.dot.className = 'status-dot';
  }
  setHidden(p.mark, !folded || !dotOf(c.state));
  // The card's own short word (the model's: Done, Finishing, Deleted); the state's for a card without one.
  const short = typeof c.short === 'string' && c.short ? c.short : shortWord(c.state);
  setText(p.short, short);
  setAttr(p.short, 'data-tone', Object.hasOwn(WORD_TONE, c.state) ? WORD_TONE[c.state] : null);
  setHidden(p.short, !folded || !short);
  const ended = !!c.result || ENDED.has(c.state);
  setText(p.time, clockWords(c.clock, { now, ended }));
  setHidden(p.time, small || !c.clock);

  // The state line (the word in the large type, the quiet detail on its baseline) and the facts line.
  const words = stateWords(c);
  setText(p.word, words.word);
  setAttr(p.word, 'data-tone', Object.hasOwn(WORD_TONE, c.state) ? WORD_TONE[c.state] : null);
  setHidden(p.word, !words.word);
  setText(p.sub, words.detail);
  setHidden(p.sub, !words.detail);
  setHidden(p.stateLine, small || !(words.word || words.detail));
  setText(p.change, words.facts);
  if (words.facts) setAttr(p.change, 'aria-label', words.factsLabel);
  setHidden(p.change, small || !words.facts);

  // The line: its painter installs no observer when it is given a width, and `narrow` then holds.
  const width = Number.isFinite(o.width) ? o.width : 0;
  if (last.line !== c.line || last.width !== width) {
    last.line = c.line;
    last.width = width;
    paintRunLine(p.line, c.line || null, { width, narrow: true });
  }
  // paintRunLine hides its host when there is no line to draw; the card hides it while it is one row too.
  const noLine = !c.line || !Array.isArray(c.line.steps) || !c.line.steps.length;
  setHidden(p.line, small || noLine);

  // The checks of a pull request: tall cells, and under them what the run waits on.
  const strip = Array.isArray(c.strip) && c.strip.length ? c.strip : null;
  const wait = c.wait || null;
  setHidden(p.strip, small || !strip);
  if (strip) {
    while (p.cells.children.length > strip.length) p.cells.lastElementChild.remove();
    while (p.cells.children.length < strip.length) make(doc, 'span', 'chat-cell', p.cells);
    strip.forEach((s, i) => setAttr(p.cells.children[i], 'data-state', s));
    setAttr(p.cells, 'aria-label', `${strip.filter((s) => s === 'done').length} of ${strip.length} checks passed`);
    setAttr(p.cells, 'role', 'img');
    setText(p.stripNote, wait ? [wait.title, wait.text].filter(Boolean).join(' · ') : '');
  }

  paintWait(doc, p, small ? null : wait, last, !!strip);
  paintAgents(p, c);
  setText(p.more, c.more || '');
  setHidden(p.more, !c.more);

  const file = c.file && typeof c.file === 'object' && c.file.path ? c.file : null;
  setHidden(p.file, !file);
  if (file) {
    const [head, tail] = splitBranchTail(file.name);
    setText(p.fileHead, head);
    setText(p.fileTail, tail);
    setAttr(p.fileName, 'title', String(file.name ?? ''));
    setAttr(p.file, 'aria-label', `Open ${file.name}`);
    setText(p.fileMore, file.more > 0 ? `+${file.more}` : '');
    setHidden(p.fileMore, !(file.more > 0));
  }

  paintActs(p, c);
  setHidden(p.foot, small);
  return el;
}
