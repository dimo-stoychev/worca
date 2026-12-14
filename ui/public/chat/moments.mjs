// ui/public/chat/moments.mjs — the chat's moments: one per message the person sent, read from the rows the chat already
// loads (nothing is stored). The pure rules (which rows make a moment; its heading, description and status; the track's
// geometry and keys), and mountMomentTrack: the stack of ticks at the conversation's left edge and its card. The panel
// (ask-panel.mjs) hands the rows over and does every scroll: nothing here writes the transcript's scrollTop.
import { RUN_STATES, PR_UNKNOWN_LOOK } from '../../../src/shared/run-model.mjs';
import { stripIntentLead } from '../../../src/shared/intent-leads.mjs';
import { plainText } from '../../../src/shared/workflow-tests/plain-text.mjs';
import { PROGRESS_CARD_TYPE } from '../ask-run-card.mjs';
import { ASK_COMPOSER_CARD_TYPES } from '../ask-composer-cards.mjs';
import { isEngineSetupNotice } from '../ask-engine.mjs';
import { parseQuotedMessage } from '../pinpoint-model.mjs';
import { renderStatusDot } from '../status-dot.mjs';
import { QUESTION_TYPE } from './question-card.mjs';
import { SCOPE_SWITCH_TYPE } from './scope-switch-card.mjs';
import { RUN_QUESTION_TYPE } from '../../../src/shared/run-question.mjs';
import { SEQUENCE_VERB_DONE, sequenceVerbWord } from '../../../src/shared/run-sequence-words.mjs';
import { oldShaperCard } from '../../../src/shared/old-shaper-card.mjs';
import { cardAwaitsPerson } from '../../../src/shared/chat-run-start.mjs';

/** Every card type is in one of these two lists, and a test fails for a new type in neither. A card with no type is a
 *  run proposal. These ask for something or stand for work: one colours its turn's tick and adds the card's status line. */
export const MOMENT_CARD_TYPES = new Set([PROGRESS_CARD_TYPE, QUESTION_TYPE, RUN_QUESTION_TYPE, ...ASK_COMPOSER_CARD_TYPES, SCOPE_SWITCH_TYPE,
  'pull-request', 'run-stop', 'changes', 'metrics', 'policy', 'proxy', 'away', 'schedule',
  'model', 'web', 'clone', 'project', 'workspace', 'actions', 'mcp', 'workflow', 'script-approval', 'environment',
  'sequence-stop', 'run-sequence']);
/** And these never show on a moment: receipts and file lists only show what happened; commands are too many to say
 *  anything; a canvas edit is the Workflows chat's and a design card a design chat's, and neither chat has the track
 *  (the design-gate card, a start_design the engine gate held, belongs to the design it starts); the old Shaper's
 *  Ship, Route and requirement-change cards are closed lines now (plan 08, 08-6). */
export const NOT_MOMENT_CARD_TYPES = new Set(['receipt', 'files', 'command', 'canvas-edit', 'design-round', 'design-questions',
  'design-sound', 'design-gate', 'ship', 'route', 'req-change']);
const GONE_STATES = new Set(['declined', 'dismissed', 'superseded']);   // Declined, or a newer proposal replaced it: nothing on its moment
const DONE_STATES = new Set(['applied', 'saved', 'started', 'scheduled', 'answered']);
const RUN_DONE = new Set(['ready', 'in-review', 'merged']);
/** A run sequence's state (plan 04) → the run state its mark takes on a moment (05-5): a stop is on a failure. */
const SEQUENCE_RUN = Object.freeze({ working: 'working', 'needs-you': 'needs-you', waiting: 'waiting', stopped: 'failed', canceled: 'stopped', done: 'ready' });

const firstLine = (text) => (String(text ?? '').split('\n').find((l) => l.trim()) || '').replace(/\s+/g, ' ').trim();
const cardTitle = (card, word) => firstLine(card.title || card.summary || card.brief || card.name) || word;
const markOf = (state) => (Object.hasOwn(RUN_STATES, state) ? { state, ...RUN_STATES[state] } : null);
const toneMark = (tone) => markOf({ wait: 'needs-you', fail: 'failed', ok: 'ready' }[tone]);
/** A card's tone, read from its block: a proposed card waits for the person unless Worca is starting it (chat flow C4). */
const toneOf = (block) => (cardAwaitsPerson(block) ? 'wait' : DONE_STATES.has(block.state) ? 'ok' : 'other');
/** Worca is starting this card by itself (C4): it reads as a started line does. A cleared key stays stored as null. */
const startingCard = (block) => block.state === 'proposed' && !cardAwaitsPerson(block);

/** A row a person sent: a user row that is not an event turn's (a card button's row nobody typed). */
const isSent = (row) => !!row && row.role === 'user' && !(Array.isArray(row.blocks) && row.blocks.some((b) => b && b.synthetic));

/** The chat's rows → one turn per message a person sent, in chat order: `{ key, user, rows }`. `rows` is what follows
 *  the message up to the next sent one: the reply, the cards, an event turn and its reply, a card Worca posted out of
 *  turn. Rows before the first sent message are in no turn. */
export function turnsOf(rows) {
  const turns = [];
  for (const row of rows || []) {
    if (!row) continue;
    if (isSent(row)) turns.push({ key: `m:${row.id}`, user: row, rows: [] });
    else if (turns.length) turns[turns.length - 1].rows.push(row);
  }
  return turns;
}

/** A moment's heading: the person's own words on one line (no intent lead, no leading quote); with no words the first
 *  file's name, then the quote's first line, then "Message". */
export function momentTitle(userRow) {
  const { quote, rest } = parseQuotedMessage(stripIntentLead(userRow && userRow.text));
  const file = ((userRow && userRow.blocks) || []).find((b) => b && b.kind === 'attachment');
  return firstLine(rest) || firstLine(file && file.name) || firstLine(quote && quote.text) || 'Message';
}

const DESCRIPTION_MAX = 320;
const READ_MAX = 4000;         // of a reply's text: far more than the marks around 320 plain characters can take
/** What a failed reply says: its classified notice's first line, else its error line's, else the stock words. */
function errorWords(row) {
  const notice = (row.blocks || []).find((b) => b && b.kind === 'notice' && (b.errorClass || isEngineSetupNotice(b)));
  return firstLine(notice && notice.text) || firstLine(row.errorMessage) || 'This turn ended with an error.';
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** `text` with its tables as words: the rule row under a table's head goes, and the cells of the head and of the rows
 *  under it lose their pipes. A pipe anywhere else is what the line says. (plainText knows no table.) */
function withoutTableMarks(text) {
  const lines = text.split('\n');
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()).filter(Boolean).join(' ');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rule = i > 0 && lines[i].includes('|') && lines[i - 1].includes('|') && TABLE_RULE.test(lines[i]);
    if (!rule) { out.push(lines[i]); continue; }
    out[out.length - 1] = cells(lines[i - 1]);
    while (i + 1 < lines.length && lines[i + 1].trim() && lines[i + 1].includes('|')) { i += 1; out.push(cells(lines[i])); }
  }
  return out.join('\n');
}
/** A reply's start as plain words on one line: plainText's marks, and the three it leaves (a table, a task box,
 *  struck text). */
const plainWords = (raw) => plainText(withoutTableMarks(raw)).replace(/^\s*\[[ xX]\]\s+/gm, '').replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1')
  .replace(/\s+/g, ' ').trim();

/** A moment's description: the first reply of the turn that has text (the live text for the row being streamed), as
 *  plain text on one line, cut at 320 characters. With no reply text: "Working…" while the turn runs, a failed reply's
 *  error words, "Stopped.", or ''. `live`: the model's live row ({ messageId, text }) or null; `busy`: a turn is in
 *  flight; `last`: this is the chat's last turn. Never the thinking, a tool call or a card: a row's text holds none. */
export function momentDescription(turn, { live = null, busy = false, last = false } = {}) {
  const replies = turn.rows.filter((r) => r && r.role === 'assistant');
  for (const row of replies) {
    const raw = (live && live.messageId === row.id && live.text) || row.text;
    const text = typeof raw === 'string' ? plainWords(raw.slice(0, READ_MAX)) : '';
    if (text) return text.slice(0, DESCRIPTION_MAX);
  }
  if ((live && turn.rows.some((r) => r && r.id === live.messageId)) || (last && busy)) return 'Working…';
  const failed = replies.find((r) => r.status === 'error');
  if (failed) return errorWords(failed);
  return replies.some((r) => r.status === 'stopped') ? 'Stopped.' : '';
}

/** One card → its status `{ tone, name, line, mark }`, or null for a card that is no moment card, declined,
 *  dismissed or superseded, or an old Shaper card (src/shared/old-shaper-card.mjs). `tone`: 'wait' | 'fail' | 'ok' | 'other'; `line`: the state words; `mark`: the status dot's model or null.
 *  A waiting card always reads "Waiting for you"; a run card keeps its live status text. */
export function cardStatus({ block, el }) {
  const card = block.card || {};
  const { state } = block;
  if (GONE_STATES.has(state) || (card.type && !MOMENT_CARD_TYPES.has(card.type))) return null;
  // A run proposal that started (or failed with a run) is its run: the live run card's status, or the proposal card's
  // one line after Start (plan 05, C10), which carries the same data-state and data-text. One Worca is starting reads
  // the same line ("Starting", chat flow C4): it never waits for you.
  if (card.type === PROGRESS_CARD_TYPE || (!card.type && (state === 'started' || startingCard(block) || (state === 'failed' && !!block.runId)))) {
    const feature = card.feature && typeof card.feature === 'object' ? card.feature : null;
    const status = el && typeof el.querySelector === 'function' ? el.querySelector('.run-status, .rpc-line[data-line="started"]') : null;
    const run = (status && status.dataset.state) || '';
    const unknown = !!status && status.dataset.prUnknown === 'true';   // never read as ready: neither the tone nor the mark
    const tone = run === 'needs-you' ? 'wait' : run === 'failed' ? 'fail' : RUN_DONE.has(run) && !unknown ? 'ok' : 'other';
    return { tone, name: firstLine((feature && feature.title) || card.title || card.brief) || 'Run',
      line: (status && status.dataset.text) || (feature ? 'Feature' : 'Run'),
      mark: unknown ? { ...markOf(run), ...PR_UNKNOWN_LOOK } : markOf(run) };
  }
  // An old Shaper proposal or feature Changes card is one closed line with nothing to press (plan 08, D14): no status.
  // A scheduled one is still its pending run (a nudge card's plain ticket still fires): a status like any scheduled card.
  if (oldShaperCard(block) && state !== 'scheduled') return null;
  // Several runs in a row that started (05-5, C15): the card's one line carries the sequence's state and word.
  if (card.type === 'run-sequence' && (state === 'started' || startingCard(block))) {
    const status = el && typeof el.querySelector === 'function' ? el.querySelector('.rpc-line[data-line="started"]') : null;
    const run = (status && Object.hasOwn(SEQUENCE_RUN, status.dataset.state) && SEQUENCE_RUN[status.dataset.state]) || '';
    const tone = run === 'needs-you' ? 'wait' : run === 'failed' ? 'fail' : run === 'ready' ? 'ok' : 'other';
    return { tone, name: firstLine(card.title) || 'Runs', line: (status && status.dataset.text) || 'Runs', mark: markOf(run) };
  }
  const made = (tone, name, line, mark = null) => (tone === 'wait' ? { tone, name, line: 'Waiting for you', mark: toneMark('wait') } : { tone, name, line, mark });
  if (card.type === QUESTION_TYPE) {
    const tone = toneOf(block);
    return made(tone, firstLine(card.question || card.title || card.text) || 'Question', state === 'answered' ? 'Answered' : 'Not answered', toneMark(tone));
  }
  if (card.type === RUN_QUESTION_TYPE) {   // a run's question (plan 06): its heading; answered by you or elsewhere, else closed
    const tone = toneOf(block);
    return made(tone, firstLine(card.summary) || 'Question', state === 'answered' ? 'Answered' : 'Not answered', toneMark(tone));
  }
  if (card.type === 'sequence-stop') {   // plan 04 C9: a stopped run sequence waits for you; answered, it says how
    const name = firstLine(card.title) || 'Run sequence';
    if (state === 'proposed') return made('wait', name, '');
    const verb = card.result && Object.hasOwn(SEQUENCE_VERB_DONE, card.result.verb) ? card.result.verb : 'none';
    // Chat flow C15: a growth stop's Retry reads Planning again.
    return made(verb === 'none' ? 'other' : 'ok', name, sequenceVerbWord(verb, { grow: !!card.grow }));
  }
  if (state === 'failed') return made('fail', cardTitle(card, 'Proposal'), 'Failed', markOf('failed'));
  if (card.type === 'workflow-build') return made(toneOf(block), cardTitle(card, 'Plan'), 'Plan');
  return made(toneOf(block), cardTitle(card, 'Proposal'), 'Proposal');
}

/** The one status a turn shows `{ tone, text, line, mark }`, or null: of its cards (in the order each row draws them:
 *  inside the answer first, then the rest) and its failed replies (a status with no name), the first that waits, else
 *  the first that failed, else the last card's. `text`: "<name> · <state words>", or the state words alone.
 *  `cardEl(blockId)`: the element that shows a card, or null for a card that is not on the page (it counts as absent). */
export function momentStatus(turn, { cardEl = () => null } = {}) {
  const all = [];
  for (const row of turn.rows) {
    if (!row) continue;
    const cards = (row.blocks || []).filter((b) => b && b.kind === 'card');
    for (const block of [...cards.filter((b) => Number.isFinite(b.textAt)), ...cards.filter((b) => !Number.isFinite(b.textAt))]) {
      const el = cardEl(block.id);
      const status = el ? cardStatus({ block, el }) : null;
      if (status) all.push(status);
    }
    if (row.role === 'assistant' && row.status === 'error') all.push({ tone: 'fail', name: '', line: 'Failed', mark: markOf('failed') });
  }
  const shown = all.find((s) => s.tone === 'wait') || all.find((s) => s.tone === 'fail') || all[all.length - 1];
  return shown ? { tone: shown.tone, text: shown.name ? `${shown.name} · ${shown.line}` : shown.line, line: shown.line, mark: shown.mark } : null;
}

/** The index of the moment being read, -1 with none: the last whose message top (`offsets`, content px) is at or
 *  above `lead` px under the top of the view; the last moment when the view is at the end of the chat; else the first. */
export function currentMoment(offsets, { scrollTop, clientHeight, scrollHeight, lead = 80 }) {
  if (!offsets.length) return -1;
  if (scrollTop + clientHeight >= scrollHeight - 1) return offsets.length - 1;
  let at = 0;
  offsets.forEach((o, i) => { if (o <= scrollTop + lead) at = i; });
  return at;
}

/** Where the stack of `count` ticks (`pitch` px each) sits in a track `height` tall: `y` px down from its top, and
 *  whether ticks lie beyond the top (`above`) or the bottom (`below`). A stack that fits is centred; a taller one puts
 *  tick `at` in the middle, never pulling an end away from its edge. */
export function stackShift({ count, at, height, pitch = 12 }) {
  const stack = count * pitch;
  if (stack <= height) return { y: Math.round((height - stack) / 2), above: false, below: false };
  const y = Math.max(height - stack, Math.min(0, Math.round(height / 2 - (Math.max(0, at) * pitch + pitch / 2))));
  return { y, above: y < 0, below: y > height - stack };
}

/** The track's box at the conversation's left edge (relative to the conversation): `inset` px in, from the
 *  transcript's top to the dock's top. `show: false` on a narrow window, where the text column leaves no room on its
 *  left for the inset, the longest tick (`reach`) and a gap, or with no height to speak of. */
export function trackRoom({ winWidth, convoRect, scrollerRect, colRect, dockTop, inset = 10, reach = 30, gap = 12 }) {
  const height = dockTop - scrollerRect.top;
  if (winWidth <= 760 || colRect.left - convoRect.left < inset + reach + gap || height < 48) return { show: false };
  return { show: true, left: inset, top: scrollerRect.top - convoRect.top, height };
}

/** `[` the previous moment, `]` the next one; null in a text field or with ⌘, Ctrl or Alt (Shift is fine: some
 *  layouts need it for brackets). */
export function momentKeyAction({ key, metaKey, ctrlKey, altKey, inField }) {
  if (inField || metaKey || ctrlKey || altKey) return null;
  return key === '[' ? 'prev' : key === ']' ? 'next' : null;
}

/** The index a step goes to, or -1 past either end: next to the last jump while that one is still on screen (a target
 *  near the end of the chat cannot reach the top), else the first moment past the line `mid` in that direction. */
export function stepTarget(offsets, { mid, top, bottom, dir, last }) {
  if (last != null && offsets[last] >= top && offsets[last] <= bottom) {
    const to = last + dir;
    return to >= 0 && to < offsets.length ? to : -1;
  }
  if (dir > 0) return offsets.findIndex((o) => o > mid + 1);
  for (let i = offsets.length - 1; i >= 0; i -= 1) if (offsets[i] < mid - 1) return i;
  return -1;
}

const LEAD = 80;               // px under the top of the view: the line that says which moment is being read
const HOLD_MS = 900;           // a jumped moment stays current this long, so a smooth scroll walks no tick on its way
const HOLD_MAX_MS = 3000;      // and past it only while the view still closes in on the message (a long jump), never past this
const PITCH = 12;              // px from one tick to the next (the stylesheet's tick height)
const CARD_LEFT = 46;          // px from the track's left edge to the card
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The track in `host` (the conversation; it does not scroll). `rows()`: the chat's rows in order, [] where the track
 * must not show. `rowEl(rowId)`, `cardEl(blockId)`: the element that shows it, or null (it then counts as absent).
 * `live()`: the model's live row ({ messageId, text }) or null; `busy()`: a turn is in flight. `reveal(userRowEl)`: the
 * panel scrolls to it. `now`, `raf`: the panel's clock and frame scheduler.
 */
export function mountMomentTrack({ doc, win, host, scroller, column, dock, rows, rowEl, cardEl, live, busy, reveal, now = () => Date.now(), raf }) {
  const make = (tag, cls, parent) => { const n = doc.createElement(tag); n.className = cls; if (parent) parent.appendChild(n); return n; };
  const el = make('div', 'chat-moments', host);
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Chat moments');
  el.hidden = true;
  const view = make('div', 'chat-moments-view', el);
  const stack = make('div', 'chat-moments-stack', view);
  // The card is the group's own child, never the view's or the stack's: it is position:fixed (.pp-pop), and a clipped
  // or transformed parent would place it and cut it.
  const card = make('div', 'pp-pop chat-moment-card', el);
  card.setAttribute('role', 'tooltip');
  const title = make('div', 'chat-moment-title', card);
  const desc = make('div', 'chat-moment-desc', card);
  const status = make('div', 'chat-moment-status', card);
  const statusText = make('span', 'chat-moment-status-text');
  desc.hidden = true;
  status.hidden = true;

  let turns = [];              // the moments of the last repaint, in chat order
  let els = [];                // each moment's message row
  let offsets = [];            // each message's top in the content, as that repaint measured it
  let marks = [];              // each moment's status (momentStatus), or null
  let order = new Map();       // moment key → its index
  const nodes = new Map();     // moment key → its tick
  const titles = new WeakMap();   // a user row → its heading (the model replaces a row it changes)
  let signature = '';
  let height = 0;              // the track's
  let centre = -1;             // the tick the stack is shifted around
  let openKey = null;          // the moment the card shows
  let openSeen = null;         // what that card was built from (seenOf)
  let lastKey = null;          // the moment of the previous jump
  let held = null;             // { key, until, far, gap }: the jumped moment, current while the jump's scroll runs
  let hovering = false;        // the pointer is over the stack: the shift holds still
  let armed = false;
  let dead = false;

  const indexOf = (key) => order.get(key) ?? -1;
  const tickOf = (t) => (t && typeof t.closest === 'function' ? t.closest('button.chat-moment') : null);
  const titleOf = (row) => { let s = titles.get(row); if (s === undefined) { s = momentTitle(row); titles.set(row, s); } return s; };
  const focusedIndex = () => { const n = tickOf(doc.activeElement); return n && stack.contains(n) ? indexOf(n.dataset.key) : -1; };
  const flag = (n, name, value) => {
    if (value === null) { if (n.hasAttribute(name)) n.removeAttribute(name); } else if (n.getAttribute(name) !== value) n.setAttribute(name, value);
  };
  const measure = () => {
    const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
    return els.map((n) => n.getBoundingClientRect().top - base);
  };

  /** The ticks near the one the card is open for grow toward it: 0 on it, 1 and 2 beside it. */
  function paintNear() {
    const at = openKey === null ? -1 : indexOf(openKey);
    for (const [key, n] of nodes) {
      const i = indexOf(key);
      const away = at < 0 || i < 0 ? 3 : Math.abs(i - at);
      flag(n, 'data-near', away > 2 ? null : String(away));
    }
  }
  function dismiss() {
    if (openKey === null) return false;
    openKey = null;
    openSeen = null;
    card.classList.remove('is-open');
    paintNear();
    return true;
  }
  /** A tick's colour and name: amber or red for a turn that waits or failed, and the name says so in words. */
  function paintTick(i) {
    const n = nodes.get(turns[i].key);
    const s = marks[i];
    const tone = s && (s.tone === 'wait' || s.tone === 'fail') ? s.tone : null;
    flag(n, 'data-tone', tone);
    flag(n, 'aria-label', tone ? `${titleOf(turns[i].user)}, ${s.line}` : titleOf(turns[i].user));
  }

  /** What moment `i`'s card is built from. A repaint compares it and reads no reply text; only a change fills the card again. */
  function seenOf(i) {
    const t = turns[i];
    const l = live();
    const mine = l && t.rows.some((r) => r && r.id === l.messageId) ? l : null;
    const s = marks[i];
    return [t.user, ...t.rows, ...t.rows.map((r) => r && r.status), mine && mine.text, !!busy(), i === turns.length - 1,
      s && s.text, s && s.mark && s.mark.state];
  }
  /** The card's lines, as text only: the heading, the description (not drawn when there is none) and the status line. */
  function fillCard(i) {
    const t = turns[i];
    title.textContent = titleOf(t.user);
    const words = momentDescription(t, { live: live(), busy: !!busy(), last: i === turns.length - 1 });
    desc.textContent = words;
    desc.hidden = !words;
    const s = marks[i];
    status.hidden = !s;
    statusText.textContent = s ? s.text : '';
    status.replaceChildren(...(s ? [...(s.mark ? [renderStatusDot(doc, s.mark)] : []), statusText] : []));
  }
  /** Beside its tick: right of the track, centred on the tick, inside the window. */
  function placeCard() {
    const tick = nodes.get(openKey);
    card.style.left = '0px';                           // measured clear of the window's edge: its size is its own
    card.style.top = '0px';
    card.classList.add('is-open');                     // laid out first: its size places it
    const box = tick.getBoundingClientRect();
    const fit = (want, size, room) => Math.max(8, Math.min(want, (room || 0) - size - 8));
    card.style.left = `${fit(el.getBoundingClientRect().left + CARD_LEFT, card.offsetWidth, win.innerWidth)}px`;
    card.style.top = `${fit(box.top + box.height / 2 - card.offsetHeight / 2, card.offsetHeight, win.innerHeight)}px`;
  }
  /** The card for `key`. Its turn's status is read again: a run card's line is live. */
  function showCard(key) {
    const i = indexOf(key);
    if (i < 0 || !nodes.has(key)) return;
    openKey = key;
    marks[i] = momentStatus(turns[i], { cardEl });
    paintTick(i);
    fillCard(i);
    openSeen = seenOf(i);
    paintNear();
    placeCard();
  }

  /** The stack's place in the track, and which of its ends have more ticks beyond them. */
  function paintShift() {
    const s = stackShift({ count: turns.length, at: Math.min(centre, turns.length - 1), height, pitch: PITCH });
    const y = `translateY(${s.y}px)`;
    if (stack.style.transform !== y) {
      stack.style.transform = y;
      if (openKey !== null) placeCard();               // its tick moved
    }
    flag(view, 'data-more', [s.above && 'above', s.below && 'below'].filter(Boolean).join(' ') || null);
  }
  /** On every scroll, from the offsets the last repaint kept: the current tick, the tab stop and the shift. Measures
   *  nothing. One tab stop for the whole track: the focused tick, else the current one. */
  function paintCurrent() {
    if (dead || el.hidden) return;
    let at = -1;
    if (held) {
      at = indexOf(held.key);
      if (at >= 0) {
        const t = now();
        const gap = Math.abs(offsets[at] - scroller.scrollTop);
        if (t >= held.until && !(t < held.far && gap < held.gap)) at = -1;   // its time is up and the view no longer closes in
        held.gap = gap;
      }
      if (at < 0) held = null;
    }
    if (at < 0) at = currentMoment(offsets, { scrollTop: scroller.scrollTop, clientHeight: scroller.clientHeight, scrollHeight: scroller.scrollHeight, lead: LEAD });
    const focused = focusedIndex();
    const stop = focused >= 0 ? focused : at;
    turns.forEach((t, i) => {
      const n = nodes.get(t.key);
      if (!n) return;                                  // mid-repaint: a focused tick's removal fires focusout before the new ticks exist
      flag(n, 'aria-current', i === at ? 'true' : null);
      if (n.tabIndex !== (i === stop ? 0 : -1)) n.tabIndex = i === stop ? 0 : -1;
    });
    if (!hovering) centre = stop;
    paintShift();
  }

  function hide() {
    el.hidden = true;
    hovering = false;
    dismiss();
  }
  /** Keyed by moment: a kept one keeps its button (and so its focus and a press in progress). */
  function syncTicks() {
    for (const [key, n] of nodes) if (!order.has(key)) { n.remove(); nodes.delete(key); }
    let at = stack.firstChild;
    for (const t of turns) {
      let n = nodes.get(t.key);
      if (!n) {
        n = make('button', 'chat-moment');
        n.type = 'button';
        n.tabIndex = -1;
        n.dataset.key = t.key;
        nodes.set(t.key, n);
      }
      if (n === at) at = at.nextSibling;
      else stack.insertBefore(n, at);
    }
  }
  function paint() {
    if (dead) return;
    turns = [];
    els = [];
    for (const t of turnsOf(rows())) {
      const n = rowEl(t.user.id);
      if (n) { turns.push(t); els.push(n); }           // a message that is not on the page has no tick
    }
    order = new Map(turns.map((t, i) => [t.key, i]));
    if (turns.length < 2) { hide(); return; }
    // Every read first, then the writes.
    const room = trackRoom({ winWidth: win.innerWidth, convoRect: host.getBoundingClientRect(), scrollerRect: scroller.getBoundingClientRect(),
      colRect: column.getBoundingClientRect(), dockTop: dock.getBoundingClientRect().top });
    if (!room.show) { hide(); return; }
    offsets = measure();
    marks = turns.map((t) => momentStatus(t, { cardEl }));
    height = room.height;
    el.hidden = false;
    el.style.left = `${room.left}px`;
    el.style.top = `${room.top}px`;
    el.style.height = `${room.height}px`;
    const next = turns.map((t) => t.key).join('|');
    if (next !== signature) { signature = next; syncTicks(); }
    turns.forEach((t, i) => paintTick(i));
    if (openKey !== null) {
      const i = indexOf(openKey);
      if (i < 0) dismiss();
      else {
        const seen = seenOf(i);
        if (!same(seen, openSeen)) { fillCard(i); openSeen = seen; }
        paintNear();
      }
    }
    paintCurrent();
  }
  /** Coalesced to one frame. */
  function refresh() {
    if (armed || dead) return;
    armed = true;
    raf(() => { armed = false; paint(); });
  }

  function jump(i) {
    lastKey = turns[i].key;
    held = { key: lastKey, until: now() + HOLD_MS, far: now() + HOLD_MAX_MS, gap: Infinity };
    reveal(els[i]);
    paintCurrent();
  }
  /** The `[` / `]` keys: one moment back (-1) or on (1), from the line that says which one is being read. → whether
   *  it moved. */
  function step(dir) {
    if (dead || el.hidden) return false;
    const at = measure();
    const top = scroller.scrollTop;
    const last = indexOf(lastKey);
    const to = stepTarget(at, { mid: top + LEAD, top, bottom: top + scroller.clientHeight, dir, last: last < 0 ? null : last });
    if (to < 0) return false;
    jump(to);
    return true;
  }

  stack.addEventListener('click', (e) => {
    const n = tickOf(e.target);
    const i = n ? indexOf(n.dataset.key) : -1;
    if (i >= 0) jump(i);
  });
  stack.addEventListener('pointerover', (e) => {
    hovering = true;
    const n = tickOf(e.target);
    if (n && n.dataset.key !== openKey) showCard(n.dataset.key);
  });
  el.addEventListener('pointerleave', () => { hovering = false; dismiss(); paintCurrent(); });
  stack.addEventListener('focusin', (e) => {
    const n = tickOf(e.target);
    if (!n) return;
    if (n.dataset.key !== openKey) showCard(n.dataset.key);
    paintCurrent();
  });
  stack.addEventListener('focusout', (e) => {
    if (tickOf(e.relatedTarget) && stack.contains(e.relatedTarget)) return;   // on to another tick: its focusin follows
    dismiss();
    paintCurrent();
  });
  stack.addEventListener('keydown', (e) => {
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    const n = tickOf(e.target);
    if (!by || !n || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const from = indexOf(n.dataset.key);
    const to = from < 0 ? null : turns[from + by];
    if (!to) return;
    centre = from + by;                                // the focus leads the shift, also under the pointer
    nodes.get(to.key).focus({ preventScroll: true });
  });

  // The track follows what no flush of the panel announces: the widgets column narrowing the conversation, a card growing,
  // a run card's state changing in place.
  const sizes = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => refresh()) : null;
  if (sizes) for (const n of [host, scroller, column]) sizes.observe(n);
  const states = typeof win.MutationObserver === 'function' ? new win.MutationObserver(() => refresh()) : null;
  if (states) states.observe(column, { subtree: true, childList: true, attributeFilter: ['data-state'] });

  function destroy() {
    if (dead) return;
    dead = true;
    if (sizes) sizes.disconnect();
    if (states) states.disconnect();
    el.remove();
  }

  return { el, refresh, paintCurrent, step, cardOpen: () => openKey !== null, dismiss, destroy };
}
