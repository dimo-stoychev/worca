// ui/public/chat/widgets-column.mjs — a chat's widgets beside the conversation (plan 02 C8, README S8). app.js makes
// one host with createChatWidgets; the panel mounts it on `aside.chat-widgets` and tells it the chat on screen, the view
// and every change of the page's width (ask-panel.mjs, C7). It loads the stored column of the chat on screen
// (`GET /api/ask/threads/:id/widgets`), paints it in the stored order (the browser never sorts, D2), folds and hides with
// Undo, and opens a row's file, attachment, run or sequence. Where the column has no room the cards fold to one chip
// above the message box (C11); a
// press opens the same aside over the page as a sheet, with a scrim. The chat head's Widgets button closes the column
// for this chat, and is the only way to open it again (the closed list is the browser's, widgets-layout.mjs). Bound
// rows read the browser's facts (widget-facts.mjs): a run the tab holds moves with its frames, with no chat turn and no
// widget request. A widget's button (C12) posts its press and shows the card it answers with (`ctx.revealCard`); the
// card's button and the chip's are one button, with one in-flight guard; its hold comes back with the next signal. What
// changes is said through the panel's polite region (C13): a widget shown for the first time in a chat, a button's new
// state; never a row. No state in module scope.
// The runs the chat follows come first (chat flow C10, C11): each RUN is a group (`div.chat-run-group`, no outline and no
// head of its own, named by the run's title; no project line, a chat works in one project) holding the run's card
// (run-card-view.mjs, its facts from run-card-facts.mjs) and the
// widgets about that run, in the follows' order; the loose widgets follow in their stored order. A group is always one
// run: a run sequence's runs are groups of their own, and a widget about a whole sequence is loose. A group folds by its
// run card's top row, the run's name (the
// choice is stored with the widgets, `POST …/widgets/groups/:key`) and has no ×: it leaves with the follow.
// Where there is no room and a followed run has not ended, the live strip (live-strip.mjs, C19) stands where the chip is:
// one row per such run, a press opens the sheet at that run's group; the chip then follows it only for the loose widgets.
// The chat head's label says how many of the followed runs need the person, start or work (C19), on every width.
// A planning run's group docks a Plans card first (D23, C9's planRowsOf through the facts' `plansOf`): one row per plan
// that run writes, a docked widget card Worca draws itself, so its fold stays in this tab and it has no ×; it shows once
// a plan is known. A folded group shows its run's card alone: nothing stands in for the widgets it hides.
// The agents that work now in the followed runs are one line on top of the message box (agents-line.mjs), the last
// thing in the chat on every width, with the column shown, folded to a chip or closed: the panel hands its slot
// (`agents`). A press on a run's name in it takes the conversation to that run's anchor (run-line-row.mjs) and lights
// it for a moment.
import { widgetView, bindTargets, widgetMark, aboutOf, rowsHero } from '../../../src/shared/chat-widgets/view.mjs';
import { RUN_STATES } from '../../../src/shared/run-model.mjs';
import { createWidgetFacts } from './widget-facts.mjs';
import { createRunCardFacts } from './run-card-facts.mjs';
import { paintRunCard } from './run-card-view.mjs';
import { paintLiveStrip, clearLiveStrip, isLive, headLiveOf, paintHeadLive, clearHeadLive } from './live-strip.mjs';
import { agentsLineOf, createAgentsLine } from './agents-line.mjs';
import { paintWidget, paintButtonFace } from './widget-card.mjs';
import { widgetsMode, readClosed, setClosed } from './widgets-layout.mjs';
import { keepFocus } from './keep-focus.mjs';
import { chatSubject } from '../feedback.mjs';
import { CREATE_PR_FAILED } from '../ship-words.mjs';
import { paintStatusDot, DONE_CHECK } from '../status-dot.mjs';
import { icon } from '../icons.mjs';

const POST_HEADERS = Object.freeze({ 'Content-Type': 'application/json' });
const widgetsUrl = (threadId) => `/api/ask/threads/${encodeURIComponent(threadId)}/widgets`;
const widgetUrl = (threadId, id) => `${widgetsUrl(threadId)}/${encodeURIComponent(id)}`;
const pressUrl = (threadId, widgetId, buttonId) =>
  `${widgetUrl(threadId, widgetId)}/buttons/${encodeURIComponent(buttonId)}/press`;
const followsUrl = (threadId) => `/api/ask/threads/${encodeURIComponent(threadId)}/follows`;
/** A group's key keeps its `:` (C10's forms are `card:…`, `run:…`, `seq:…:N`); anything else is encoded. */
const groupUrl = (threadId, key) => `${widgetsUrl(threadId)}/groups/${encodeURIComponent(key).replace(/%3A/gi, ':')}`;
/** How long after a frame that may change what the chat follows the follows are read again (C10). */
const FOLLOWS_AFTER_MS = 400;
/** How long a run's anchor stays lit after a press on its name in the agents line. */
const ANCHOR_LIT_MS = 1600;
/** What a run card's status line loses to the column's width: the group's padding (9, each side) and
 *  the card's line and padding (1 + 18, each side): a 306px column gives the line 250px, the card's content width. */
const LINE_INSET = 2 * 9 + 2 * (1 + 18);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** A follow the column can paint (C10's shape; a key and a run's kind: every follow is one run). */
const goodFollow = (f) => isObj(f) && typeof f.key === 'string' && !!f.key && f.kind === 'run';
/** What a button's new state is said as (C13). */
const STATE_WORDS = Object.freeze({ ready: 'ready', waiting: 'waiting for your answer', starting: 'starting', scheduled: 'scheduled' });

/** The chip's mark: a view's mark (`widgetMark`) → the shared status dot's model, as the card paints its rows. */
const CHIP_DOTS = Object.freeze({
  done: DONE_CHECK,
  work: Object.freeze({ ...RUN_STATES.working, state: 'working' }),
  ask: Object.freeze({ ...RUN_STATES['needs-you'], state: 'needs-you' }),
  wait: Object.freeze({ ...RUN_STATES.waiting, state: 'waiting' }),
  failed: Object.freeze({ ...RUN_STATES.failed, state: 'failed' }),
});

function make(doc, tag, cls) {
  const n = doc.createElement(tag);
  n.className = cls;
  return n;
}
/** Writes only a change. */
function setText(n, text) { if (n.textContent !== text) n.textContent = text; }
function setAttr(n, name, value) { if (n.getAttribute(name) !== value) n.setAttribute(name, value); }

/** The server's own words for a refusal, else the status. */
async function reasonOf(res) {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string' && body.error) return body.error;
  } catch { /* no body */ }
  return `HTTP ${res.status}`;
}

/**
 * @param {{ fetch: Function, storage?: Storage|null, now?: () => number, runStore?: object|null, controls?: object|null,
 *   openFile: (run: string, path: string, list?: object[]) => void, openRun: (ref: object) => void, openGroup: (id: string) => void,
 *   openAttachment: (threadId: string, att: object) => void, notify: (o: object) => void, pressTimeoutMs?: number }} deps
 *   `openFile`'s `list`: the files a run's card counted (C8), when it has them;
 *   `pressTimeoutMs`: a press with no answer by then is said as failed (C12); `controls`: app.js's chatRunControls
 *   (resume, openShipIt, prHost), which a run card's actions call
 * @returns {{ mount(slots: object, ctx: object): { onSignal(frame), onFrame(frame), relayout(), reload(), sheetOpen(),
 *   closeSheet(), destroy() }, onFrame(frame) }}  the host's `onFrame` hands a frame to every mounted column
 */
export function createChatWidgets({ fetch, storage = null, now = () => Date.now(), runStore = null, controls = null,
  openFile, openRun, openGroup, openAttachment, notify, pressTimeoutMs = 15000 }) {
  const mounts = new Set();

  /**
   * @param {{ page: HTMLElement, column: HTMLElement, scrim: HTMLElement|null, chip: HTMLElement|null, head: HTMLElement|null,
   *   strip?: HTMLElement|null, live?: HTMLElement|null, agents?: HTMLElement|null }} slots  `strip`: the live strip's
   *   host, beside the chip (C19); `live`: the head's label (`span.chat-head-live`); `agents`: the agents line's host, on
   *   top of the message box
   * @param {object} ctx  the panel's: doc, win, threadId(), view(), host(), chatsPushWidth(), watch(fn),
   *   announce(text), attachment(id), revealCard(cardId), revealQuestion(ref), revealNode(el), closeChats()
   */
  function mount(slots, ctx) {
    const { page, column } = slots;
    const chip = slots.chip || null;
    const scrim = slots.scrim || null;
    const head = slots.head || null;
    const strip = slots.strip || null;
    const liveLabel = slots.live || null;
    const agentsHost = slots.agents || null;
    const doc = ctx.doc;
    let destroyed = false;
    let gen = 0;                 // the newest load; an older answer is dropped
    let thread = null;           // the chat whose column is shown or loading
    let data = null;             // its answer: { rev, widgets, folded: Set, holds }, null while none came
    const hiding = new Set();    // ids hidden here whose POST has not answered (or answered ok) — left out of the paint
    const cards = new Map();     // widget id → { el, key }
    const seen = new Map();      // chat id → Set of widget ids shown in this page (a card rises in once)
    let firstView = null;        // the first shown widget's view: the chip's title and mark
    let sheet = null;            // { opener } while the aside is open as a sheet over the page
    let chipParts = null;        // the chip's button and its parts, built on the first chip
    const pressing = new Set();  // "<chat>\n<widget>/<button>" of every press whose answer has not come: one guard per button
    const btnStates = new Map(); // chat id → Map "<widget>/<button>" → the state last painted (C13: a change is said)
    let follows = null;          // the runs the chat follows (C10), in their order; null while no read came
    let fgen = 0;                // the newest follows read; an older answer is dropped
    let groupFold = {};          // follow key → 'open' | 'folded': the stored choices, and this tab's own
    const groups = new Map();    // follow key → the group's nodes and its follow
    const seenGroups = new Map();   // chat id → Set of follow keys shown in this page (a group is announced once)
    let firstGroup = null;       // the first group's { title, state }: the chip's title and mark
    let firstLoose = null;       // the first loose widget's view, and how many loose widgets: the chip beside the strip
    let looseCount = 0;
    const groupCards = new Map(); // follow key → its RunCard as last painted (null: no facts yet): the strip and the label
    const planCards = new Map();  // follow key → { el, key }: a planning run's Plans card (D23)
    const plansFolded = new Set(); // follow keys whose Plans card is folded in this tab
    let stripKeys = new Set();   // the follow keys the strip shows a row of now
    let lineW = 0;               // the width last given to the run cards' status lines
    let refollow = null;         // the timer of a follows read that is due
    let lit = null;              // { el, timer }: the anchor's card lit by a press in the agents line
    const keeper = keepFocus(column, doc);

    // The bound rows' facts; a change repaints the cards whose view changed (paint compares each view's JSON).
    const live = createWidgetFacts({ runStore, fetch, now, onChange: () => { if (!destroyed && data) paint(); } });
    const facts = (kind, id) => live.facts(kind, id);
    // The followed runs' facts (C11): a change, and the tick of a group on screen, repaint (the card writes only changes).
    const runFacts = createRunCardFacts({ runStore, fetch, now, doc,
      onChange: () => { if (!destroyed && thread) paint(); },
      canCreatePr: () => { try { return !!controls && typeof controls.prHost === 'function' && controls.prHost() !== false; } catch { return false; } },
      shown: (f) => groupShown(f.key) || stripShown(f.key) || agentsShown() });
    // The agents that work now (agents-line.mjs): one line in the panel's slot, painted with every paint of the column.
    const agentsLine = agentsHost ? createAgentsLine(doc, { onJump: (key) => jumpToAnchor(key) }) : null;
    if (agentsLine) agentsHost.replaceChildren(agentsLine.el);
    const visible = () => (data ? data.widgets.filter((w) => w && !hiding.has(w.id)) : []);
    const shownFollows = () => follows || [];
    const say = (o) => notify({ ...o, subject: chatSubject(thread) });
    /** The chat the column should show now, or null (not a thread, nothing on screen). */
    const wanted = () => (ctx.view() === 'thread' && ctx.threadId()) || null;

    const closedHere = () => !!thread && readClosed(storage).includes(thread);

    function setMode() {
      const mode = widgetsMode({
        count: shownFollows().length + visible().length,   // a group counts as a card (C11)
        thread: thread && ctx.view() === 'thread' ? thread : null,
        pageW: page.clientWidth,
        chatsW: ctx.chatsPushWidth(),
        winW: ctx.win.innerWidth || 0,
        dock: ctx.host() === 'dock',
        closed: closedHere(),
      });
      const shown = mode === 'chip' && !chip ? 'none' : mode;   // a page with no chip slot shows no chip
      if (page.dataset.widgets !== shown) page.dataset.widgets = shown;
      // The sheet is the chip's: room again (the column) or nothing to show closes it by itself.
      if (sheet && shown !== 'chip') {
        const inside = column.contains(doc.activeElement);
        closeSheet({ focus: false });
        if (inside && shown === 'none') { try { page.querySelector('textarea.ask-input')?.focus(); } catch { /* detached */ } }
      }
      paintStrip(shown);
      paintChip(shown);
      paintToggle(shown);
      paintLabel();
    }

    // ---- the live strip (C19): the followed runs that have not ended, where the chip is
    const liveFollows = () => shownFollows().filter((f) => isLive(f, groupCards.get(f.key) ?? null));
    /** Whether the strip shows now: the chip's mode, a strip slot and a run at work. */
    const stripOn = (shown) => !!strip && shown === 'chip' && liveFollows().length > 0;

    function paintStrip(shown) {
      if (!strip) return;
      const on = stripOn(shown);
      if (strip.hidden !== !on) strip.hidden = !on;
      if (!on) { stripKeys = new Set(); return; }
      const rows = liveFollows().map((f) => ({ key: f.key, title: String(f.title ?? ''), card: groupCards.get(f.key) ?? null }));
      paintLiveStrip(doc, strip, rows, { now: now(), onPress: (key, btn) => openSheet(btn, key) });
      stripKeys = new Set(rows.slice(0, strip.querySelectorAll(':scope > .chat-live-row').length).map((r) => r.key));
    }

    /** Whether a follow's row is on screen in the strip now (the facts' tick asks, so its time moves). */
    function stripShown(key) {
      return !!strip && !strip.hidden && stripKeys.has(key) && !strip.closest('.hidden, [hidden]');
    }

    /** The head's label (C19): what the followed runs that have not ended do, on every width. */
    function paintLabel() {
      if (!liveLabel) return;
      const head = thread ? headLiveOf(shownFollows().map((f) => ({ follow: f, card: groupCards.get(f.key) ?? null }))) : null;
      paintHeadLive(doc, liveLabel, head);
    }

    // ---- the chip (C11): the first widget's mark, its title and "+N" for the others, then the first widget's first
    // button: the card's own (one guard, C12), small, primary while ready
    function buildChip() {
      const open = make(doc, 'button', 'chat-widgets-chip-open');
      open.type = 'button';
      open.setAttribute('aria-haspopup', 'dialog');
      open.setAttribute('aria-controls', 'chat-widgets');
      open.setAttribute('aria-expanded', 'false');
      const mark = make(doc, 'span', 'chat-widgets-chip-mark');
      const title = make(doc, 'span', 'chat-widgets-chip-title');
      const more = make(doc, 'span', 'chat-widgets-chip-more');
      more.hidden = true;
      open.append(mark, title, more);
      open.addEventListener('click', () => openSheet(open));
      chip.replaceChildren(open);
      return { open, mark, title, more };
    }

    /** `m`: the shared status dot's model, or null. */
    function paintChipMark(box, m) {
      if (!m) { if (box.firstChild) box.replaceChildren(); return; }
      let dot = box.firstElementChild;
      if (!dot) { dot = doc.createElement('span'); box.append(dot); }
      paintStatusDot(dot, m);
    }

    function paintChip(shown) {
      if (!chip) return;
      // Beside the strip the chip row is there only for loose widgets (C19).
      const on = shown === 'chip' && !(stripOn(shown) && looseCount === 0);
      if (chip.hidden !== !on) chip.hidden = !on;
      if (!on) return;
      const parts = chipParts || (chipParts = buildChip());
      // Beside the strip (C19) the chip says the loose widgets only: the runs are the strip's.
      const besideStrip = stripOn(shown);
      const group = besideStrip ? null : firstGroup;
      const view = besideStrip ? firstLoose : firstView;
      const n = besideStrip ? looseCount - 1 : shownFollows().length + visible().length - 1;
      // The first group's title and mark, else the first widget's (C11).
      const title = String((group ? group.title : view && view.title) ?? '');
      setText(parts.title, title);
      setText(parts.more, n > 0 ? `+${n}` : '');
      if (parts.more.hidden !== !(n > 0)) parts.more.hidden = !(n > 0);
      setAttr(parts.open, 'aria-label', n > 0 ? `Show widgets: ${title} and ${n} more` : `Show widgets: ${title}`);
      setAttr(parts.open, 'aria-expanded', String(!!sheet));
      const mark = group ? null : view ? widgetMark(view) : null;
      paintChipMark(parts.mark, group ? (Object.hasOwn(RUN_STATES, group.state) ? { ...RUN_STATES[group.state], state: group.state } : null)
        : mark && Object.hasOwn(CHIP_DOTS, mark) ? CHIP_DOTS[mark] : null);
      paintChipButton(parts, group, view);
    }

    function paintChipButton(parts, group, view) {
      // A group first: the chip has no button (a run card's actions stay on the card).
      const button = !group && view && Array.isArray(view.buttons) ? view.buttons[0] : null;
      if (!button) {
        if (parts.btn) { parts.btn.remove(); parts.btn = null; }
        return;
      }
      if (!parts.btn) {
        parts.btn = make(doc, 'button', 'btn btn-pill btn-soft');
        parts.btn.type = 'button';
        parts.btn.addEventListener('click', () => {
          const v = parts.view;
          const b = v && Array.isArray(v.buttons) ? v.buttons[0] : null;
          if (b) press(v, b);
        });
      }
      parts.view = view;
      if (parts.btn.parentNode !== chip || chip.lastElementChild !== parts.btn) chip.append(parts.btn);
      const cls = (button.state || 'ready') === 'ready' ? 'btn btn-primary btn-pill btn-accent' : 'btn btn-pill btn-soft';
      if (parts.btn.className !== cls) parts.btn.className = cls;
      paintButtonFace(doc, parts.btn, button);
    }

    // ---- the head's button (C11): hidden with no widget and in the side column; pressed while the cards show, and its
    // four squares are then filled (chat-widgets.css)
    let toggle = null;
    if (head) {
      toggle = make(doc, 'button', 'btn btn-quiet btn-icon chat-head-btn chat-widgets-toggle');
      toggle.type = 'button';
      toggle.setAttribute('aria-label', 'Widgets');
      toggle.title = 'Widgets';
      toggle.setAttribute('aria-controls', 'chat-widgets');
      toggle.setAttribute('aria-pressed', 'false');
      toggle.hidden = true;
      toggle.append(icon(doc, 'widgets', 16));
      toggle.addEventListener('click', () => pressToggle());
      head.append(toggle);
    }

    function paintToggle(shown) {
      if (!toggle) return;
      const hide = shown === 'none' || ctx.host() === 'dock';
      if (toggle.hidden !== hide) toggle.hidden = hide;
      setAttr(toggle, 'aria-pressed', String(shown === 'column' || !!sheet));
    }

    /** Column → closed (the chip); chip because closed → open (the column, else the sheet); chip for want of room → the sheet. */
    function pressToggle() {
      if (destroyed || !thread) return;
      if (sheet) { closeSheet(); return; }
      const shown = page.dataset.widgets;
      if (shown === 'column') { setClosed(storage, thread, true); setMode(); return; }
      if (shown !== 'chip') return;
      if (closedHere()) {
        setClosed(storage, thread, false);
        setMode();
        if (page.dataset.widgets !== 'chip') return;
      }
      openSheet(toggle);
    }

    // ---- the sheet (C11, D14): the same aside over the page, a scrim behind it
    /** `key`: a strip row's follow — the sheet opens at that run's group (C19), else at the first. */
    function openSheet(opener, key = null) {
      if (destroyed || sheet || page.dataset.widgets !== 'chip') return;
      sheet = { opener: opener || null };
      page.dataset.widgetsSheet = 'open';
      column.setAttribute('role', 'dialog');
      if (scrim && scrim.hidden) scrim.hidden = false;
      try { if (typeof ctx.closeChats === 'function') ctx.closeChats(); } catch { /* the panel's own trouble */ }
      paintChip(page.dataset.widgets);
      paintToggle(page.dataset.widgets);
      // That run's group (a strip row's press), else the first group's fold button, else the first card's (C11).
      const at = key ? groups.get(key) : null;
      const first = (at && at.el.isConnected && at.card ? at.card.querySelector('.chat-run-fold') : null)
        || column.querySelector(':scope > .chat-run-group .chat-run-fold')
        || column.querySelector(':scope > section.chat-widget .chat-widget-fold');
      try { first?.focus(); } catch { /* detached */ }
      if (at && at.el.isConnected && typeof at.el.scrollIntoView === 'function') {
        try { at.el.scrollIntoView({ block: 'start' }); } catch { /* detached */ }
      }
    }

    function closeSheet({ focus = true } = {}) {
      if (!sheet) return;
      const { opener } = sheet;
      sheet = null;
      delete page.dataset.widgetsSheet;
      column.removeAttribute('role');
      if (scrim && !scrim.hidden) scrim.hidden = true;
      paintChip(page.dataset.widgets);
      paintToggle(page.dataset.widgets);
      if (focus && opener && opener.isConnected) { try { opener.focus(); } catch { /* detached */ } }
    }

    // Escape on the sheet. The panel's onDocKeydown (document capture) closes it first and prevents the default, so this
    // stands down then: one Escape closes one thing.
    const onColumnKey = (e) => {
      if (e.key !== 'Escape' || !sheet || e.defaultPrevented) return;
      e.preventDefault();
      closeSheet();
    };
    column.addEventListener('keydown', onColumnKey);
    const onScrim = () => closeSheet();
    if (scrim) scrim.addEventListener('click', onScrim);

    function clear() {
      gen += 1;
      fgen += 1;
      thread = null;
      data = null;
      firstView = null;
      firstGroup = null;
      firstLoose = null;
      looseCount = 0;
      groupCards.clear();
      follows = null;
      groupFold = {};
      if (refollow) { clearTimeout(refollow); refollow = null; }
      hiding.clear();
      for (const c of cards.values()) c.el.remove();
      cards.clear();
      for (const g of groups.values()) g.el.remove();
      groups.clear();
      for (const c of planCards.values()) c.el.remove();
      planCards.clear();
      if (agentsLine) agentsLine.paint(null);
      unlight();
      live.want([]);
      runFacts.want([]);
    }

    const handlers = {
      open: (target) => openTarget(target),
      fold: (view) => fold(view),
      hide: (view) => hide(view),
      press: (view, button) => press(view, button),
    };

    const guardKey = (at, widgetId, buttonId) => `${at}\n${widgetId}/${buttonId}`;

    /** The view to paint: each button carries `busy` while a press of it is out (the guard's set, never the DOM). */
    function withBusy(view) {
      if (!Array.isArray(view.buttons) || !view.buttons.length) return view;
      return { ...view, buttons: view.buttons.map((b) => (pressing.has(guardKey(thread, view.id, b.id)) ? { ...b, busy: true } : b)) };
    }

    /** C13: a button's state that changed since the last paint in this chat is said; its first paint is not. */
    function sayStates(view) {
      let known = btnStates.get(thread);
      if (!known) { known = new Map(); btnStates.set(thread, known); }
      for (const b of Array.isArray(view.buttons) ? view.buttons : []) {
        const k = `${view.id}/${b.id}`;
        const was = known.get(k);
        const now = b.state || 'ready';
        known.set(k, now);
        if (was !== undefined && was !== now) ctx.announce(`${String(b.label ?? '')}: ${STATE_WORDS[now] || now}`);
      }
    }

    /** C11: a group's fold, its run's card's. The person's choice wins; else open while the run goes and folded once it
     *  ended. */
    const foldedOf = (f) => (groupFold[f.key] === 'folded' ? true : groupFold[f.key] === 'open' ? false : !!f.ended);
    /** Chat widgets fixes C13 (D12): the group's docked cards are hidden by the person's fold alone, never by the run's
     *  end. */
    const foldHides = (f) => groupFold[f.key] === 'folded';
    /** A docked card no fold hides: one with a button that can be pressed. `busy` is not asked: the card would blink
     *  away during its own press. */
    const keepsShown = (view) => Array.isArray(view && view.buttons) && view.buttons.some((b) => isObj(b) && (b.state || 'ready') === 'ready');

    /** run → the key of the group a widget about it docks in: that run's own group. A widget about a run sequence is
     *  about several runs, so it docks nowhere. */
    function dockIndex(fl) {
      const by = new Map();
      for (const f of fl) for (const id of runFacts.runsOf(f)) if (!by.has(`run:${id}`)) by.set(`run:${id}`, f.key);
      return by;
    }

    /** The group's node (C11's DOM); its run card, which carries the run's name and the fold, is painted by paintGroup. */
    function buildGroup() {
      const el = make(doc, 'div', 'chat-run-group');
      el.setAttribute('role', 'group');
      const g = { el, card: null, follow: null };
      g.handlers = cardHandlers(g);
      return g;
    }

    /** What a run card's actions do (C12): every control is called with the run's fullest reference. */
    function cardHandlers(g) {
      const ref = () => runFacts.refOf(g.follow);
      const openIt = () => openRun(ref());
      return {
        answer: () => {
          const r = ref();
          let revealed = false;
          try { revealed = typeof ctx.revealQuestion === 'function' && ctx.revealQuestion(r) === true; } catch { /* the panel's own trouble */ }
          if (!revealed) openRun(r);   // the chat holds no open question of this run
        },
        resume: () => { if (controls && typeof controls.resume === 'function') controls.resume(ref()); else openRun(ref()); },
        open: openIt,
        // The dialog answers how it ended: a failure is said, as the run's own Create PR says it; a Cancel is not.
        createPr: async () => {
          if (!controls || typeof controls.openShipIt !== 'function') { openIt(); return; }
          let out = null;
          try { out = await controls.openShipIt(ref()); } catch (e) { out = { opened: false, error: e && e.message ? e.message : String(e) }; }
          if (!destroyed && isObj(out) && out.opened === false && out.error) say({ tone: 'err', title: CREATE_PR_FAILED, detail: String(out.error) });
        },
        // The files the card counted go on to the viewer, which steps through them (C8).
        openFile: (path, list) => {
          const pid = ref().pipelineId;
          if (!pid) return;
          if (Array.isArray(list) && list.length) openFile(pid, path, list);
          else openFile(pid, path);
        },
        viewPr: (href) => { if (href) { try { ctx.win.open(href, '_blank', 'noopener'); } catch { /* blocked */ } } },
        fold: () => { if (g.follow) foldGroup(g.follow); },
      };
    }

    /** C9: whether a card of the group already opens a file of the run `f` stands for: a row of one of `views` whose
     *  `opens.file.run` is one of its runs. Only the rows a view shows count (a row behind "+N more" does not). */
    function opensRunFile(f, views) {
      const ids = runFacts.runsOf(f);
      return views.some((view) => isObj(view) && Array.isArray(view.rows) && view.rows.some((row) => isObj(row)
        && isObj(row.opens) && isObj(row.opens.file) && ids.has(row.opens.file.run)));
    }

    /** `hides`: how many docked cards the fold hides now, or would hide (the fold's name and the folded row say it).
     *  `fileTaken`: a card beside the run's already opens one of its files, so the run's card shows none (C9). */
    function paintGroup(g, f, folded, hides, fileTaken = false) {
      const title = String(f.title ?? '');
      setAttr(g.el, 'aria-label', title);
      setAttr(g.el, 'data-key', f.key);
      setAttr(g.el, 'data-folded', String(folded));
      const card = runFacts.cardOf(f, { fileTaken });
      // No facts yet: the card is its top row alone (the run's name, the fold).
      g.card = paintRunCard(doc, g.card, card || {}, g.handlers, { now: now(), width: lineW, title, folded, hides });
      if (g.el.firstChild !== g.card) g.el.insertBefore(g.card, g.el.firstChild);
      return card;
    }

    /** A planning run's Plans card's view (D23): the plans it writes as rows, once one is known; else null. A row whose
     *  plan has a file opens it in the run `f.run` (C10). */
    function plansView(f) {
      if (f.plans !== true) return null;
      const p = runFacts.plansOf(f);
      if (!p || !Array.isArray(p.rows) || !p.rows.length) return null;
      return { id: `plans:${f.key}`, title: 'Plans', sub: p.sub, folded: plansFolded.has(f.key), hero: rowsHero(p.rows), rows: p.rows, hideable: false };
    }

    /** The Plans card of the group of `f`, built or repainted; said the first time it shows, as a widget is. Its fold is
     *  this tab's: there is no stored widget to post it to. */
    function placePlans(f, view, hide, seenHere) {
      const key = JSON.stringify(view);
      let c = planCards.get(f.key);
      const handlers = { open: (target) => openTarget(target),
        fold: () => { if (plansFolded.has(f.key)) plansFolded.delete(f.key); else plansFolded.add(f.key); paint(); } };
      if (!c) {
        c = { el: paintWidget(doc, null, view, handlers), key };
        planCards.set(f.key, c);
      } else if (c.key !== key) {
        paintWidget(doc, c.el, view, handlers);
        c.key = key;
      }
      if (c.el.hidden !== hide) c.el.hidden = hide;
      if (!hide && !seenHere.has(view.id)) {
        ctx.announce(`Shown beside the chat: ${view.title}`);
        const el = c.el;
        el.setAttribute('data-enter', '');
        el.addEventListener('animationend', () => el.removeAttribute('data-enter'), { once: true });
        seenHere.add(view.id);
      }
      return c;
    }

    /** A widget's card, built or repainted; `hide`: it sits in a folded group. Said the first time it shows (C13). */
    function placeCard(w, view, hide, seenHere) {
      const key = JSON.stringify(view);
      let c = cards.get(w.id);
      if (!c) {
        c = { el: paintWidget(doc, null, view, handlers), key };
        cards.set(w.id, c);
      } else if (c.key !== key) {
        paintWidget(doc, c.el, view, handlers);
        c.key = key;
      }
      if (c.el.hidden !== hide) c.el.hidden = hide;
      if (!hide && !seenHere.has(w.id)) {
        ctx.announce(`Shown beside the chat: ${String(view.title ?? '')}`);
        const el = c.el;
        el.setAttribute('data-enter', '');
        // Dropped once the rise ran: an ancestor hidden and shown again would replay it.
        el.addEventListener('animationend', () => el.removeAttribute('data-enter'), { once: true });
        seenHere.add(w.id);
      }
      return c;
    }

    function paint() {
      const list = visible();
      const fl = shownFollows();
      const keep = new Set(list.map((w) => w.id));
      for (const [id, c] of cards) if (!keep.has(id)) { c.el.remove(); cards.delete(id); }
      const fkeep = new Set(fl.map((f) => f.key));
      for (const [key, g] of groups) if (!fkeep.has(key)) { g.el.remove(); groups.delete(key); }
      for (const [key, c] of planCards) if (!fkeep.has(key)) { c.el.remove(); planCards.delete(key); }
      for (const key of groupCards.keys()) if (!fkeep.has(key)) groupCards.delete(key);
      let seenHere = seen.get(thread);
      if (!seenHere) { seenHere = new Set(); seen.set(thread, seenHere); }
      let seenG = seenGroups.get(thread);
      if (!seenG) { seenG = new Set(); seenGroups.set(thread, seenG); }
      live.want(list.flatMap((w) => bindTargets(w)));
      // Each widget's view, then where it goes: a group's (its about), else loose. The stored order is kept in both.
      const views = new Map();
      firstView = null;
      for (const w of list) {
        const view = withBusy(widgetView(w, facts, { holds: data.holds, folded: data.folded.has(w.id) }));
        sayStates(view);
        views.set(w.id, view);
      }
      const dock = dockIndex(fl);
      const docked = new Map();
      const loose = [];
      for (const w of list) {
        const a = aboutOf(w);
        const key = a && a.run ? dock.get(`run:${a.run}`) : null;
        if (key) { if (!docked.has(key)) docked.set(key, []); docked.get(key).push(w); }
        else loose.push(w);
      }
      const cw = column.clientWidth;
      lineW = cw > LINE_INSET ? cw - LINE_INSET : 0;
      firstGroup = null;
      const order = [];
      for (const f of fl) {
        let g = groups.get(f.key);
        if (!g) { g = buildGroup(); groups.set(f.key, g); }
        g.follow = f;
        const folded = foldedOf(f);
        const mine = docked.get(f.key) || [];
        const plans = plansView(f);
        const personFold = foldHides(f);
        // What a fold of the person's hides (C13): the Plans card and every docked card without a ready button. A run's
        // end folds its card alone, so a group folded by it hides none now, and a press opens it.
        const hideable = (plans ? 1 : 0) + mine.filter((w) => !keepsShown(views.get(w.id))).length;
        // The views of the group's other cards, known before the run's card is painted: the docked widgets' and the
        // Plans card's, whose rows open the plans' files (C10).
        const fileTaken = opensRunFile(f, [...mine.map((w) => views.get(w.id)), plans]);
        const card = paintGroup(g, f, folded, folded && !personFold ? 0 : hideable, fileTaken);
        groupCards.set(f.key, card || null);
        if (!firstGroup) firstGroup = { title: String(f.title ?? ''), state: card ? card.state : null };
        if (!seenG.has(f.key)) { seenG.add(f.key); ctx.announce(`Shown beside the chat: ${String(f.title ?? '')}`); }
        let prev = g.card;
        if (plans) {
          if (!firstView) firstView = plans;
          const c = placePlans(f, plans, personFold, seenHere);
          if (prev.nextSibling !== c.el) g.el.insertBefore(c.el, prev.nextSibling);
          prev = c.el;
        } else if (planCards.has(f.key)) {
          planCards.get(f.key).el.remove();
          planCards.delete(f.key);
        }
        for (const w of mine) {
          const view = views.get(w.id);
          if (!firstView) firstView = view;
          const c = placeCard(w, view, personFold && !keepsShown(view), seenHere);
          if (prev.nextSibling !== c.el) g.el.insertBefore(c.el, prev.nextSibling);
          prev = c.el;
        }
        order.push(g.el);
      }
      firstLoose = loose.length ? views.get(loose[0].id) : null;
      looseCount = loose.length;
      for (const w of loose) {
        const view = views.get(w.id);
        if (!firstView) firstView = view;
        order.push(placeCard(w, view, false, seenHere).el);
      }
      let prev = null;
      for (const el of order) {
        const at = prev ? prev.nextSibling : column.firstChild;
        if (at !== el) column.insertBefore(el, at);
        prev = el;
      }
      paintAgents(fl);
      setMode();
    }

    // ---- the agents line: who works now in the followed runs, the last thing in the chat
    function paintAgents(fl) {
      if (!agentsLine) return;
      const runs = thread && ctx.view() === 'thread'
        ? fl.filter((f) => !f.ended).map((f) => ({ key: f.key, title: String(f.title ?? ''), agents: runFacts.agentsOf(f) })) : [];
      agentsLine.paint(agentsLineOf(runs));
    }

    /** Whether the agents line is on screen now (the facts' tick asks, so what an agent does keeps moving). */
    function agentsShown() {
      return !!agentsLine && agentsLine.shown() && agentsHost.isConnected && !agentsHost.closest('.hidden, [hidden]');
    }

    /** The anchor of a followed run in the conversation: the one in the card the follow names (the place where the
     *  person asked), else the line its row stamps with the run (`data-run`, the live id in `data-live-run`; a
     *  sequence's with the sequence). */
    function anchorOf(f) {
      if (f.cardId) {
        const card = [...page.querySelectorAll('[data-card-id]')].find((n) => n.dataset.cardId === f.cardId) || null;
        const own = card ? card.querySelector('.rpc-anchor') : null;
        if (own) return own;
      }
      const ids = runFacts.runsOf(f);
      for (const a of page.querySelectorAll('.rpc-anchor')) {
        const d = a.dataset;
        if ((d.run && ids.has(d.run)) || (d.liveRun && ids.has(d.liveRun)) || (f.sequence && d.sequence === f.sequence)) return a;
      }
      return null;
    }

    function unlight() {
      if (!lit) return;
      clearTimeout(lit.timer);
      lit.el.removeAttribute('data-lit');
      lit = null;
    }

    /** A press on a run's name in the agents line: the conversation goes to that run's anchor, lit for a moment. With
     *  no anchor on screen (an older part of the chat that is not loaded) nothing moves. */
    function jumpToAnchor(key) {
      const f = shownFollows().find((x) => x.key === key);
      if (destroyed || !f) return;
      const a = anchorOf(f);
      if (!a || a.closest('[hidden]')) return;
      // The panel scrolls there as the reader's own scroll (the pin to the end would undo a plain one).
      let moved = false;
      try { moved = typeof ctx.revealNode === 'function' && ctx.revealNode(a) === true; } catch { /* the panel's own trouble */ }
      if (!moved && typeof a.scrollIntoView === 'function') a.scrollIntoView({ block: 'center' });
      unlight();
      const el = a.closest('.rpc-card') || a;
      el.setAttribute('data-lit', 'true');
      lit = { el, timer: setTimeout(() => { if (lit && lit.el === el) unlight(); }, ANCHOR_LIT_MS) };
    }

    /** Whether a group's card is on screen now: in the column, or in the open sheet (the facts' tick asks). */
    function groupShown(key) {
      const g = groups.get(key);
      if (!g || !g.el.isConnected || g.el.closest('.hidden, [hidden]')) return false;
      const m = page.dataset.widgets;
      return m === 'column' || (m === 'chip' && !!sheet);
    }

    async function load(id) {
      const my = ++gen;
      thread = id;
      let res;
      let body = null;
      try {
        res = await fetch(widgetsUrl(id));
        if (res.ok) body = await res.json();
      } catch {
        return;                  // offline, or no body: keep what is shown
      }
      if (destroyed || my !== gen) return;   // a switch or a newer load bumped gen: an older answer paints nothing
      if (res.status === 404) {          // the chat is gone on the server
        data = { rev: 0, widgets: [], folded: new Set(), holds: {}, writers: {} };
        groupFold = {};
      } else if (!res.ok) return;  // another failure keeps what is shown
      else {
        data = {
          rev: Number(body && body.rev) || 0,
          widgets: Array.isArray(body && body.widgets) ? body.widgets.filter((w) => w && typeof w.id === 'string') : [],
          folded: new Set(Array.isArray(body && body.folded) ? body.folded : []),
          holds: body && body.holds && typeof body.holds === 'object' ? body.holds : {},
          writers: isObj(body && body.writers) ? body.writers : {},
        };
        groupFold = isObj(body && body.groupFold) ? { ...body.groupFold } : {};
      }
      hiding.clear();
      paint();
    }

    /** C10: the runs the chat follows. A failure keeps what is shown; a 404 (the chat is gone) shows none. */
    async function loadFollows(id) {
      const my = ++fgen;
      let res;
      let body = null;
      try {
        res = await fetch(followsUrl(id));
        if (res.ok) body = await res.json();
      } catch {
        return;
      }
      if (destroyed || my !== fgen || thread !== id) return;
      if (res.status === 404) follows = [];
      else if (!res.ok) return;
      else follows = Array.isArray(body && body.follows) ? body.follows.filter(goodFollow) : [];
      runFacts.want(follows);
      paint();
    }

    /** C10: the follows are read again a moment after a frame that may change them; frames close together read once. */
    function refollowSoon() {
      if (destroyed || !thread) return;
      if (refollow) clearTimeout(refollow);
      const at = thread;
      refollow = setTimeout(() => {
        refollow = null;
        if (!destroyed && thread === at && wanted() === at) loadFollows(at);
      }, FOLLOWS_AFTER_MS);
    }

    /** A card of this chat that turned `started` and is no follow yet. */
    const startedNew = (blocks) => Array.isArray(blocks) && blocks.some((b) => isObj(b) && b.kind === 'card' && b.state === 'started'
      && !shownFollows().some((f) => f.cardId === b.id));

    /** A server frame (the host hands every one on): a run of this chat moved, a card of it started a run, a run
     *  sequence changed while the chat follows one, or a run settled or its pull request or watch moved (those frames
     *  name no chat). */
    function onFrame(frame) {
      if (destroyed || !isObj(frame) || !thread || !wanted()) return;
      if (frame.type === 'run-groups-changed') {
        if (shownFollows().some((f) => f.sequence)) refollowSoon();   // a sequence's next run is a new follow
        return;
      }
      // Chat widgets fixes C3: a run settled (its live id), or its pull request or watch moved: its card reads it again.
      // A run of the chat may have ended, been archived or deleted: the follows are read again.
      if (frame.type === 'pipelines-changed') {
        if (shownFollows().length) refollowSoon();
        if (frame.settledRunId) runFacts.again(String(frame.settledRunId));
        return;
      }
      if (frame.type === 'run-pr-changed' || frame.type === 'pr-watch-changed') {
        if (frame.pipelineId) runFacts.again(String(frame.pipelineId));
        return;
      }
      if (frame.threadId !== thread) return;
      if (frame.type === 'ask-run-status') refollowSoon();
      else if (frame.type === 'ask-card' && startedNew([frame.block])) refollowSoon();
      else if (frame.type === 'ask-message' && isObj(frame.message) && startedNew(frame.message.blocks)) refollowSoon();
    }

    /** The chat on screen changed, or the view: clear at once and load; else only lay out. */
    function relayout() {
      if (destroyed) return;
      const want = wanted();
      if (want !== thread) {
        clear();
        if (want) { load(want); loadFollows(want); }
      }
      setMode();
      // A new width: the run cards' status lines are laid out again (C12).
      const cw = column.clientWidth;
      if (groups.size && (cw > LINE_INSET ? cw - LINE_INSET : 0) !== lineW) paint();
    }

    function reload() {
      if (destroyed) return;
      const want = wanted();
      if (!want) { relayout(); return; }
      if (want !== thread) clear();
      live.again();              // a failed fact read is asked again now: the server may be back
      load(want);
      loadFollows(want);         // a reconnect: what the chat follows may have moved while offline
    }

    function onSignal(frame) {
      if (destroyed || !frame || !thread || frame.threadId !== thread || !wanted()) return;
      if (!data || Number(frame.rev) > data.rev) load(thread);
    }

    function openTarget(target) {
      if (!target) return;
      if (target.file) openFile(target.file.run, target.file.path);
      else if (target.run) openRun(live.refOf(target.run) ?? { pipelineId: target.run });   // the fullest reference known
      else if (target.group) openGroup(target.group);
      else if (target.attachment) {
        const att = ctx.attachment(target.attachment);
        if (att) openAttachment(thread, att);
        else say({ tone: 'info', title: 'This file is no longer in the chat.' });
      }
    }

    /** One press's answer: { status, body } or { failed: detail } (a network failure, or none in pressTimeoutMs). */
    async function postPress(at, widgetId, buttonId) {
      let timer = null;
      const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ failed: 'No answer' }), pressTimeoutMs); });
      const asked = (async () => {
        try {
          const res = await fetch(pressUrl(at, widgetId, buttonId), { method: 'POST' });
          let body = null;
          try { body = await res.json(); } catch { /* no body */ }
          return { status: res.status, ok: res.ok, body: body && typeof body === 'object' ? body : {} };
        } catch (e) {
          return { failed: (e && e.message) || 'No answer' };
        }
      })();
      try { return await Promise.race([asked, late]); } finally { clearTimeout(timer); }
    }

    /**
     * C12: a press. The guard is checked first, so a second press (or the chip's and the card's together) posts once and
     * leaves the first press's busy state alone; a held button (its card open, starting or scheduled) posts nothing.
     * The answer belongs to the chat it was pressed in: after a switch it shows nothing (Δ1).
     */
    async function press(view, button) {
      if (destroyed || !thread || !data || !view || !button) return;
      const at = thread;
      const key = guardKey(at, view.id, button.id);
      if (pressing.has(key)) return;
      if ((button.state || 'ready') !== 'ready') return;
      const label = String(button.label ?? '');
      pressing.add(key);
      paint();
      const out = await postPress(at, view.id, button.id);
      pressing.delete(key);
      if (destroyed) return;
      if (thread === at && data) paint();   // ready again; the hold comes with the next signal
      if (thread !== at || wanted() !== at) return;
      if (out.failed) { say({ tone: 'err', title: `Could not press "${label}".`, detail: out.failed }); return; }
      const err = typeof out.body.error === 'string' ? out.body.error : '';
      if (out.ok) {
        if (typeof out.body.cardId === 'string' && out.body.cardId) ctx.revealCard(out.body.cardId);
        return;
      }
      if (out.status === 409 && err === 'busy') { say({ tone: 'warn', title: 'The chat is replying. Try again in a moment.' }); return; }
      if (out.status === 409 && err === 'refused') {
        say({ tone: 'warn', title: `This can't be started any more: ${String(out.body.reason ?? '')}` });
        return;
      }
      if (out.status === 409 && err === 'pressing') return;   // pressed in another window: its hold comes with the signal
      if ((out.status === 409 && err === 'changed') || out.status === 404) { load(at); return; }   // the column moved, or the button is gone
      say({ tone: 'err', title: `Could not press "${label}".`, detail: err || `HTTP ${out.status}` });
    }

    async function post(id, body) {
      try {
        const res = await fetch(widgetUrl(thread, id), { method: 'POST', headers: POST_HEADERS, body: JSON.stringify(body) });
        return res.ok ? { ok: true } : { ok: false, status: res.status, detail: await reasonOf(res) };
      } catch (e) {
        return { ok: false, status: 0, detail: (e && e.message) || 'No answer' };
      }
    }

    async function fold(view) {
      if (!data || !thread) return;
      const id = view.id;
      const at = thread;
      const next = !data.folded.has(id);
      const flip = (on) => { if (on) data.folded.add(id); else data.folded.delete(id); paint(); };
      flip(next);
      const out = await post(id, { folded: next });
      if (out.ok || destroyed || thread !== at || !data) return;
      flip(!next);
      say({ tone: 'err', title: 'Could not fold the widget.', detail: out.detail });
    }

    /** Where the focus goes after a hide (C11): the next card beside it (in its group, or loose); in a group with no
     *  other card, the group's fold button; else the composer. */
    function focusAfterHide(id) {
      const el = cards.get(id)?.el;
      const card = (n) => !!n && n.matches('section.chat-widget') && !n.hidden;
      let next = el ? el.nextElementSibling : null;
      while (next && !card(next)) next = next.nextElementSibling;
      const group = el && el.parentElement && el.parentElement.matches('.chat-run-group') ? el.parentElement : null;
      if (!next && group) {
        next = el.previousElementSibling;
        while (next && !card(next)) next = next.previousElementSibling;
      }
      const fold = group ? group.querySelector('.chat-run-fold') : null;
      return () => {
        const target = (next && next.isConnected && next.querySelector('.chat-widget-fold'))
          || (fold && fold.isConnected ? fold : null)
          || page.querySelector('textarea.ask-input');
        try { target?.focus(); } catch { /* detached */ }
      };
    }

    /** C11: a group folds or opens; the choice is stored, and put back when the server refuses it. */
    async function foldGroup(f) {
      if (destroyed || !thread) return;
      const at = thread;
      const key = f.key;
      const had = Object.hasOwn(groupFold, key) ? groupFold[key] : undefined;
      const next = !foldedOf(f);
      groupFold = { ...groupFold, [key]: next ? 'folded' : 'open' };
      paint();
      let out;
      try {
        const res = await fetch(groupUrl(at, key), { method: 'POST', headers: POST_HEADERS, body: JSON.stringify({ folded: next }) });
        out = res.ok ? { ok: true } : { ok: false, detail: await reasonOf(res) };
      } catch (e) {
        out = { ok: false, detail: (e && e.message) || 'No answer' };
      }
      if (out.ok || destroyed || thread !== at) return;
      const back = { ...groupFold };
      if (had === undefined) delete back[key]; else back[key] = had;
      groupFold = back;
      paint();
      say({ tone: 'err', title: next ? 'Could not fold the run.' : 'Could not open the run.', detail: out.detail });
    }

    async function hide(view) {
      if (!data || !thread) return;
      const id = view.id;
      const title = String(view.title ?? '');
      const at = thread;
      const focusNext = focusAfterHide(id);
      hiding.add(id);
      paint();
      focusNext();
      const out = await post(id, { hidden: true });
      if (destroyed || thread !== at) return;
      if (!out.ok) {
        hiding.delete(id);
        paint();
        say({ tone: 'err', title: 'Could not hide the widget.', detail: out.detail });
        return;
      }
      say({ tone: 'info', title: 'Hidden', detail: title, key: 'chat-widget-hidden', action: { label: 'Undo', run: () => undo(at, id) } });
    }

    async function undo(at, id) {
      if (destroyed) return;
      let res;
      try {
        res = await fetch(widgetUrl(at, id), { method: 'POST', headers: POST_HEADERS, body: JSON.stringify({ hidden: false }) });
      } catch (e) {
        notify({ tone: 'err', title: 'Could not show the widget again.', detail: (e && e.message) || 'No answer', subject: chatSubject(at) });
        return;
      }
      if (destroyed) return;
      if (res.status === 409) {
        notify({ tone: 'warn', title: "It can't come back now.", detail: 'The chat changed what is shown since. Ask the chat to show it again.',
          subject: chatSubject(at) });
        return;
      }
      if (!res.ok) {
        notify({ tone: 'err', title: 'Could not show the widget again.', detail: await reasonOf(res), subject: chatSubject(at) });
        return;
      }
      if (thread === at && wanted() === at) load(at);
    }

    // The width rule reads the page and the Chats list, never the conversation: its width follows the decision (C10).
    let ro = null;
    if (typeof ctx.win.ResizeObserver === 'function') {
      ro = new ctx.win.ResizeObserver(() => relayout());
      ro.observe(page);
      const chats = page.querySelector(':scope > .chat-history');
      if (chats) ro.observe(chats);
    }
    const unwatch = ctx.watch((kind) => {
      if (kind !== 'thread' || destroyed) return;
      const want = wanted();
      if (want && want !== thread) relayout();   // else relayout already loads it, or it loads now
    });

    const handle = Object.freeze({
      onSignal,
      onFrame,
      relayout,
      reload,
      sheetOpen: () => !!sheet,
      closeSheet: () => closeSheet(),
      destroy() {
        if (destroyed) return;
        closeSheet({ focus: false });
        destroyed = true;
        mounts.delete(handle);
        gen += 1;
        fgen += 1;
        if (refollow) { clearTimeout(refollow); refollow = null; }
        column.removeEventListener('keydown', onColumnKey);
        if (scrim) scrim.removeEventListener('click', onScrim);
        if (toggle) { toggle.remove(); toggle = null; }
        if (chip) { chip.replaceChildren(); chip.hidden = true; chipParts = null; }
        if (strip) { clearLiveStrip(strip); strip.hidden = true; }
        clearHeadLive(liveLabel);
        unlight();
        if (agentsLine) agentsLine.el.remove();
        if (ro) { ro.disconnect(); ro = null; }
        try { unwatch(); } catch { /* the panel's own trouble */ }
        keeper.destroy();
        live.destroy();
        runFacts.destroy();
      },
    });
    mounts.add(handle);
    return handle;
  }

  /** Every server frame app.js sees: each mounted column takes what concerns its chat. */
  function onFrame(frame) {
    for (const m of [...mounts]) { try { m.onFrame(frame); } catch { /* one column's trouble stays its own */ } }
  }

  return Object.freeze({ mount, onFrame });
}
