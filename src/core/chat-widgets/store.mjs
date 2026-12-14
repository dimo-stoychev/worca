// src/core/chat-widgets/store.mjs — the chat's widget column, `ask_threads.widgets` (plan 01 C5, README S4).
//
// One JSON document per chat: { v: 1, rev, widgets, folded, hidden: [{ id, title, was }], holds, groupFold, writers,
// eventProposals }. `groupFold` (chat flow C11) is the person's fold of each run group, `{ [follow key]: 'open'|'folded' }`
// (an absent key is the default: open while the run goes on, folded once it ended); `writers` is who wrote each widget,
// `{ [widget id]: 'person'|'event' }` (none reads as 'event'); `eventProposals` is where a button's proposal came from
// (chat flow D5): the hashes of the buttons' proposals on every widget a turn that is not the person's sent whole to
// set_widgets (shown, or left out because the person hid it) and on a widget stored before the entries; a propose_run
// card of such a turn is not recorded here. At most EVENT_PROPOSALS_MAX, the oldest first. Every write keeps all three, in this key order: two of them compare documents as JSON text. NULL (or a value that does not read as a document) is the empty document. This module holds the only SQL on the column: one read,
// one write, and the instr() test of `columnHoldsCard`. The column is never mapped in rowToThread (it would ride every
// row of the Chats list) and no write goes through updateThread: a widget change never bumps the chat's Last activity.
//
// Every write is read, change, write inside one tx(), and writes only when the document (without `rev`) changed;
// `rev` is then the stored `rev` + 1. A missing thread throws ChatWidgetsError NO_THREAD.
import { createHash } from 'node:crypto';
import { getDb, prepare, tx } from '../db.mjs';
import { tierOfFor } from './server-facts.mjs';

export class ChatWidgetsError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'ChatWidgetsError';
    this.code = code;
  }
}

export const EMPTY_WIDGET_DOC = Object.freeze({
  v: 1, rev: 0,
  widgets: Object.freeze([]), folded: Object.freeze([]), hidden: Object.freeze([]), holds: Object.freeze({}),
  groupFold: Object.freeze({}), writers: Object.freeze({}), eventProposals: Object.freeze([]),
});

/** A run group's key: one of the three forms of a follow's key (chat flow C10): a card, a run's pipeline id, a sequence's
 *  member (its sequence and position; a sequence's bare id is the key of a group it had before every run got its own). */
export const GROUP_KEY_RE = /^(?:card:card_[0-9a-f]{8}|run:[0-9a-f]{8}|seq:seq_[0-9a-f]{12}(?::[1-9][0-9]{0,2})?)$/;
/** The group folds kept per chat; past it the oldest go. */
export const GROUP_FOLD_MAX = 50;
/** The event proposals kept per chat; past it the oldest go (the column's own event buttons are always kept). */
export const EVENT_PROPOSALS_MAX = 200;

const HOLD_STATES = new Set(['waiting', 'starting', 'scheduled']);
const FOLD_VALUES = new Set(['open', 'folded']);
const WRITER_VALUES = new Set(['person', 'event']);
const WIDGET_ID = /^[a-z][a-z0-9-]{0,31}$/;
const PROPOSAL_HASH = /^[0-9a-f]{24}$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const json = (v) => JSON.stringify(v);
const emptyDoc = () => ({ v: 1, rev: 0, widgets: [], folded: [], hidden: [], holds: {}, groupFold: {}, writers: {}, eventProposals: [] });
const holdKey = (widgetId, buttonId) => `${widgetId}/${buttonId}`;
const widgetIdOfKey = (key) => key.slice(0, key.indexOf('/'));
const buttonsOf = (w) => (Array.isArray(w && w.buttons) ? w.buttons : []);

/** Keys sorted at every depth, arrays in their order, strings trimmed, a key whose value is null or empty left out: two
 *  spellings of one proposal are one value. (Unknown keys and values equal to a default still count: only the proposal
 *  check knows those.) */
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (isObj(v)) {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      const c = canonical(v[k]);
      if (c !== null && c !== undefined && c !== '') out[k] = c;
    }
    return out;
  }
  return typeof v === 'string' ? v.trim() : v;
}
/** A button's proposal as a hash (24 hex), whatever its key order, button id or widget. A press stamps it on its card
 *  (holds.mjs, `fromProposal`). */
export const proposalHash = (propose) => createHash('sha256').update(json(canonical(propose ?? null))).digest('hex').slice(0, 24);
/** The event proposals as stored: the oldest first and the ones still on the column (`shown`) last, so the bound never
 *  drops those. */
function boundedProposals(fromEvent, shown) {
  const live = new Set(shown.flatMap((w) => buttonsOf(w).map((b) => proposalHash(b.propose))).filter((h) => fromEvent.has(h)));
  return [...[...fromEvent].filter((h) => !live.has(h)), ...live].slice(-EVENT_PROPOSALS_MAX);
}

/** A stored value → a document; anything that does not read as one is the empty document. */
function toDoc(text) {
  if (typeof text !== 'string' || !text) return emptyDoc();
  let d;
  try { d = JSON.parse(text); } catch { return emptyDoc(); }
  if (!isObj(d) || d.v !== 1) return emptyDoc();
  const holds = {};
  if (isObj(d.holds)) {
    for (const [k, h] of Object.entries(d.holds)) {
      if (k.includes('/') && isObj(h) && typeof h.card === 'string' && HOLD_STATES.has(h.state)) holds[k] = { card: h.card, state: h.state };
    }
  }
  const groupFold = {};
  if (isObj(d.groupFold)) {
    for (const [k, v] of Object.entries(d.groupFold)) if (GROUP_KEY_RE.test(k) && FOLD_VALUES.has(v)) groupFold[k] = v;
  }
  const writers = {};
  if (isObj(d.writers)) {
    for (const [k, v] of Object.entries(d.writers)) if (WIDGET_ID.test(k) && WRITER_VALUES.has(v)) writers[k] = v;
  }
  return {
    v: 1,
    rev: Number.isInteger(d.rev) && d.rev >= 0 ? d.rev : 0,
    widgets: Array.isArray(d.widgets) ? d.widgets.filter((w) => isObj(w) && typeof w.id === 'string') : [],
    folded: Array.isArray(d.folded) ? d.folded.filter((id) => typeof id === 'string') : [],
    hidden: Array.isArray(d.hidden)
      ? d.hidden.filter((h) => isObj(h) && typeof h.id === 'string')
        .map((h) => ({ id: h.id, title: typeof h.title === 'string' ? h.title : '', was: isObj(h.was) ? h.was : null }))
      : [],
    holds,
    groupFold,
    writers,
    eventProposals: Array.isArray(d.eventProposals) ? d.eventProposals.filter((h) => typeof h === 'string' && PROPOSAL_HASH.test(h)) : [],
  };
}

/** The one read. `undefined` when the thread has no row. */
function readColumn(threadId) {
  getDb();
  const row = prepare('SELECT widgets FROM ask_threads WHERE id = ?').get(threadId);
  return row ? row.widgets : undefined;
}

const withoutRev = (doc) => json({ ...doc, rev: 0 });

/**
 * Read, change, write in one tx. `change(doc)` gets a copy of the stored document and returns
 * `{ doc: next, ...extra }` (next without a new rev), or `{ result }` to answer without a write.
 */
function update(threadId, change) {
  return tx(() => {
    const text = readColumn(threadId);
    if (text === undefined) throw new ChatWidgetsError('NO_THREAD', `no thread ${threadId}`);
    const stored = toDoc(text);
    const out = change(structuredClone(stored), stored);
    if ('result' in out) return out.result;
    const { doc: next, answer } = out;
    if (withoutRev(next) === withoutRev(stored)) return answer(false, stored);
    const doc = { v: 1, rev: stored.rev + 1, widgets: next.widgets, folded: next.folded, hidden: next.hidden, holds: next.holds,
      groupFold: next.groupFold, writers: next.writers, eventProposals: next.eventProposals };
    prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(json(doc), threadId);
    return answer(true, doc);
  });
}

/** Groups 1 (a button), 2 (`tierOf(w) === 2`), 3 (the rest), stable in the given order (W38). */
function ordered(widgets, tierOf) {
  const group = (w) => (buttonsOf(w).length ? 1 : tierOf(w) === 2 ? 2 : 3);
  return widgets.map((w, i) => ({ w, i, g: group(w) })).sort((a, b) => a.g - b.g || a.i - b.i).map((x) => x.w);
}
const tierFn = (tierOf, doc) => (typeof tierOf === 'function' ? tierOf : tierOfFor(doc));

/** @returns {object} the chat's document (a copy); the empty document for NULL, an unreadable value or no thread */
export function readWidgetDoc(threadId) {
  return toDoc(readColumn(threadId));
}

/**
 * Store the chat's whole list (checked). An id in `keep` is an entry the call sent by id only: its record is taken from
 * the column as stored at this write (shown, or the hidden entry's copy), never from a copy read before the caller's
 * awaits, since a swap may have turned a held button into its run's row since (and the tool child is another process);
 * a kept id the column no longer holds is not written.
 * Who wrote a widget (chat flow C11, review focus 3): the ids in `whole` (the widgets the call sent in full) get
 * `'person'` when `origin === 'person'`, else `'event'`; a widget kept by id keeps its entry, a hidden one keeps its
 * entry for Undo, and an entry whose widget is neither listed nor hidden is dropped. A write that changes nothing
 * changes no entry. Chat flow D5: a widget a person's turn sends whole is still the event's when one of its buttons
 * carries a proposal a turn that is not the person's wrote (`eventProposals`, matched by content: key order, button id
 * and widget do not count), or when it shows a hidden widget again (by id, or by title, W41) that was not the person's.
 * A write by a turn that is not the person's adds to `eventProposals` the proposals of every widget it sent whole, the
 * ones left out because the person hid them too (a widget with no entry, from before the entries, counts as well); a
 * person's write, a drop or a hide removes none (only the bound does). A write whose only news is such a left-out
 * proposal stores it and changes nothing else: the column, Undo and the holds stay, and it answers `changed: false`. A
 * woken turn's proposal sent again with any change to it is the person's turn's own proposal.
 * @param {{ show?: string[], whole?: string[], keep?: string[], origin?: string, tierOf?: Function|null }} [opts]
 *   `keep`: the ids sent by id only; `origin`: the turn's (`'person'`, or an event's); none is an event's
 * @returns {{ changed: boolean, doc: object, hidden: string[] }}  `changed`: whether the column the person sees changed;
 *   `hidden`: ids sent and left out because the person hid them
 */
export function writeWidgetList(threadId, widgets, { show = [], whole = [], keep = [], origin = 'event', tierOf = null } = {}) {
  const given = Array.isArray(widgets) ? widgets : [];
  const showSet = new Set(Array.isArray(show) ? show : []);
  const wholeSet = new Set(Array.isArray(whole) ? whole : []);
  const keepSet = new Set(Array.isArray(keep) ? keep : []);
  const writer = origin === 'person' ? 'person' : 'event';
  // An event write's own proposals: every widget it sent whole, kept or left out (a hidden widget's proposal is still the
  // woken turn's when a person's turn shows it later, chat flow D5).
  const sentByEvent = writer === 'event'
    ? given.filter((w) => wholeSet.has(w.id)).flatMap((w) => buttonsOf(w).map((b) => proposalHash(b.propose)))
    : [];
  let leftOut = [];
  return update(threadId, (doc, stored) => {
    leftOut = [];
    // Each id-only entry as the column holds it now (the list's order kept).
    const list = given.flatMap((w) => {
      if (!w || !keepSet.has(w.id)) return [w];
      const shownNow = doc.widgets.find((x) => x.id === w.id);
      if (shownNow) return [shownNow];
      const hiddenNow = doc.hidden.find((h) => h.id === w.id);
      if (hiddenNow) return [hiddenNow.was || { id: hiddenNow.id, title: hiddenNow.title, rows: [], buttons: [] }];
      return [];
    });
    let hidden = doc.hidden;
    const kept = [];
    // Shown again from a hidden entry: whether any entry it brings back was not the person's (none reads as 'event').
    const reshownFromEvent = new Set();
    // The title match is for a NEW widget only (W41): an id the column already holds, shown or hidden, is matched by id.
    const storedIds = new Set([...stored.widgets.map((w) => w.id), ...stored.hidden.map((h) => h.id)]);
    for (const w of list) {
      const matches = (h) => h.id === w.id || (!storedIds.has(w.id) && h.title === w.title);
      if (hidden.some(matches)) {
        if (showSet.has(w.id)) {
          if (hidden.some((h) => matches(h) && stored.writers[h.id] !== 'person')) reshownFromEvent.add(w.id);
          hidden = hidden.filter((h) => !matches(h));
          kept.push(w);
        } else leftOut.push(w.id);
      } else kept.push(w);
    }
    // The buttons as stored, shown or kept for Undo: a hold stays only while its button's proposal is unchanged.
    const storedButton = new Map();
    for (const w of [...stored.widgets, ...stored.hidden.map((h) => h.was).filter(Boolean)]) {
      for (const b of buttonsOf(w)) storedButton.set(holdKey(w.id, b.id), json(b.propose));
    }
    const keptById = new Map(kept.map((w) => [w.id, w]));
    const hiddenIds = new Set(hidden.map((h) => h.id));
    const holds = {};
    for (const [key, h] of Object.entries(doc.holds)) {
      const wid = widgetIdOfKey(key);
      const w = keptById.get(wid);
      if (w) {
        const b = buttonsOf(w).find((x) => holdKey(wid, x.id) === key);
        if (b && storedButton.get(key) === json(b.propose)) holds[key] = h;
      } else if (hiddenIds.has(wid)) holds[key] = h;   // hidden: Undo may bring it back
    }
    const folded = doc.folded.filter((id) => keptById.has(id) || hiddenIds.has(id));
    const storedById = new Map(stored.widgets.map((w) => [w.id, json(w)]));
    const sameSet = kept.length === stored.widgets.length && kept.every((w) => storedById.get(w.id) === json(w));
    const changed = !sameSet || json(hidden) !== json(stored.hidden) || json(holds) !== json(stored.holds)
      || json(folded) !== json(stored.folded);
    if (!changed) {
      const fresh = sentByEvent.filter((h) => !stored.eventProposals.includes(h));
      if (!fresh.length) return { result: { changed: false, doc: stored, hidden: leftOut } };
      // Only a left-out widget's proposals are new: store them, and nothing the person sees (Undo and the holds live on).
      const eventProposals = boundedProposals(new Set([...stored.eventProposals, ...fresh]), stored.widgets);
      return { doc: { ...stored, eventProposals }, answer: (_changed, d) => ({ changed: false, doc: d, hidden: leftOut }) };
    }
    // Undo ends with the chat's next accepted change (S4): a hidden widget's holds go with its `was`.
    const nextHidden = hidden.map((h) => ({ id: h.id, title: h.title, was: null }));
    const nextHolds = Object.fromEntries(Object.entries(holds).filter(([key]) => keptById.has(widgetIdOfKey(key))));
    // Every proposal a turn that is not the person's wrote: the stored set, plus the buttons of each stored widget with no
    // entry at all, shown or kept for Undo (written before the entries: it reads as an event's).
    const fromEvent = new Set(stored.eventProposals);
    const noEntry = (id) => !Object.hasOwn(stored.writers, id);
    for (const w of stored.widgets) if (noEntry(w.id)) for (const b of buttonsOf(w)) fromEvent.add(proposalHash(b.propose));
    for (const h of stored.hidden) if (h.was && noEntry(h.id)) for (const b of buttonsOf(h.was)) fromEvent.add(proposalHash(b.propose));
    const writers = {};
    for (const [id, w] of Object.entries(doc.writers)) if (keptById.has(id) || hiddenIds.has(id)) writers[id] = w;
    for (const w of kept) {
      if (!wholeSet.has(w.id)) continue;
      // A person's turn that sends a woken turn's proposal (copied from get_widgets or the conversation, in any spelling,
      // under any ids) does not make it the person's Start (chat flow D5).
      const carried = buttonsOf(w).some((b) => fromEvent.has(proposalHash(b.propose)));
      writers[w.id] = writer === 'person' && !carried && !reshownFromEvent.has(w.id) ? 'person' : 'event';
    }
    // This write's own proposals when it is an event's, kept or left out.
    for (const h of sentByEvent) fromEvent.add(h);
    const eventProposals = boundedProposals(fromEvent, kept);
    const next = { v: 1, rev: stored.rev, widgets: kept, folded, hidden: nextHidden, holds: nextHolds, groupFold: doc.groupFold,
      writers, eventProposals };
    next.widgets = ordered(kept, tierFn(tierOf, next));
    return { doc: next, answer: (didChange, d) => ({ changed: didChange, doc: d, hidden: leftOut }) };
  });
}

/** Fold or open a shown widget. No new order. @returns {{ changed: boolean, doc: object }} */
export function setWidgetFolded(threadId, id, folded) {
  return update(threadId, (doc) => {
    if (doc.widgets.some((w) => w.id === id)) {
      const has = doc.folded.includes(id);
      if (folded && !has) doc.folded = [...doc.folded, id];
      if (!folded && has) doc.folded = doc.folded.filter((x) => x !== id);
    }
    return { doc, answer: (changed, d) => ({ changed, doc: d }) };
  });
}

/**
 * Fold or open a run group (chat flow C11). The value is kept even where it is the default: the person chose it. At most
 * GROUP_FOLD_MAX keys; a changed key becomes the newest and the oldest go. A key of no follow's form is not stored.
 * @returns {{ changed: boolean, doc: object }}
 */
export function setGroupFolded(threadId, key, folded) {
  return update(threadId, (doc) => {
    const value = folded ? 'folded' : 'open';
    if (typeof key === 'string' && GROUP_KEY_RE.test(key) && doc.groupFold[key] !== value) {
      const rest = Object.entries(doc.groupFold).filter(([k]) => k !== key);
      doc.groupFold = Object.fromEntries([...rest, [key, value]].slice(-GROUP_FOLD_MAX));
    }
    return { doc, answer: (changed, d) => ({ changed, doc: d }) };
  });
}

/**
 * Hide a shown widget (kept for Undo, its fold and holds stay) or bring a hidden one back.
 * @returns {{ changed: boolean, doc: object } | { error: 'gone' }}
 */
export function setWidgetHidden(threadId, id, hidden, { tierOf = null } = {}) {
  return update(threadId, (doc) => {
    if (hidden) {
      const w = doc.widgets.find((x) => x.id === id);
      if (w) {
        doc.widgets = doc.widgets.filter((x) => x.id !== id);
        doc.hidden = [...doc.hidden, { id, title: w.title, was: w }];
        doc.widgets = ordered(doc.widgets, tierFn(tierOf, doc));
      }
    } else {
      const h = doc.hidden.find((x) => x.id === id);
      if (h && !h.was) return { result: { error: 'gone' } };
      if (h) {
        doc.hidden = doc.hidden.filter((x) => x.id !== id);
        doc.widgets = ordered([...doc.widgets, h.was], tierFn(tierOf, doc));
      }
    }
    return { doc, answer: (changed, d) => ({ changed, doc: d }) };
  });
}

/** Hold a shown widget's button for a card: `state` 'starting' while Worca starts the card (chat flow C4), else 'waiting'.
 *  `proposal`: the card's proposal hash (its `fromProposal`); when given, the button holds only while its proposal is
 *  still that one (a turn may have written a new offer on the same button since the card was posted).
 *  @returns {object|null} the document, or null for no such button */
export function holdButton(threadId, widgetId, buttonId, cardId, state = 'waiting', { proposal = null } = {}) {
  return update(threadId, (doc) => {
    const w = doc.widgets.find((x) => x.id === widgetId);
    const b = w ? buttonsOf(w).find((x) => x.id === buttonId) : null;
    if (!b || (proposal && proposalHash(b.propose) !== proposal)) return { result: null };
    doc.holds[holdKey(widgetId, buttonId)] = { card: cardId, state: HOLD_STATES.has(state) ? state : 'waiting' };
    return { doc, answer: (_changed, d) => d };
  });
}

const holdOfCard = (doc, cardId) => Object.keys(doc.holds).find((k) => doc.holds[k].card === cardId);

/** The hold of a card: `state` null releases it, else sets it. @returns {{ changed: boolean, doc: object }} */
export function setHoldState(threadId, cardId, state) {
  return update(threadId, (doc) => {
    const key = holdOfCard(doc, cardId);
    if (key) {
      if (state == null) delete doc.holds[key];
      else doc.holds[key] = { card: cardId, state };
    }
    return { doc, answer: (changed, d) => ({ changed, doc: d }) };
  });
}

/** Widget `w` with its button `bid` turned into the row `{ bind, label }`, or null when it has no such button. */
function withButtonSwapped(w, bid, bind) {
  const button = w ? buttonsOf(w).find((b) => b.id === bid) : null;
  if (!button) return null;
  return { ...w, rows: [...(Array.isArray(w.rows) ? w.rows : []), { bind, label: button.label }], buttons: buttonsOf(w).filter((b) => b.id !== bid) };
}

/**
 * The card's hold ends; when its widget still has the button, the button becomes the row
 * `{ bind, label: <the button's label> }` after the widget's last row (a 13th row is allowed, W35): ordered again when
 * shown, and inside the copy kept for Undo when hidden (M12: else Undo brings back a ready button for a card that started,
 * and a press posts a second card and a second run).
 * @param {{ run: string } | { group: string }} bind
 * @returns {{ changed: boolean, doc: object }}
 */
export function swapButton(threadId, cardId, bind, { tierOf = null } = {}) {
  return update(threadId, (doc) => {
    const key = holdOfCard(doc, cardId);
    if (key) {
      delete doc.holds[key];
      const wid = widgetIdOfKey(key);
      const bid = key.slice(wid.length + 1);
      const i = doc.widgets.findIndex((w) => w.id === wid);
      const shown = i >= 0 ? withButtonSwapped(doc.widgets[i], bid, bind) : null;
      if (shown) {
        doc.widgets[i] = shown;
        doc.widgets = ordered(doc.widgets, tierFn(tierOf, doc));
      } else if (i < 0) {
        const j = doc.hidden.findIndex((h) => h.id === wid && h.was);
        const kept = j >= 0 ? withButtonSwapped(doc.hidden[j].was, bid, bind) : null;
        if (kept) doc.hidden = doc.hidden.map((h, n) => (n === j ? { ...h, was: kept } : h));
      }
    }
    return { doc, answer: (changed, d) => ({ changed, doc: d }) };
  });
}

/** For the turn's context line (W14). @returns {{ shown: Array<{id,title}>, hidden: string[] } | null} */
export function widgetHeaderFacts(threadId) {
  const doc = readWidgetDoc(threadId);
  if (!doc.widgets.length && !doc.hidden.length) return null;
  return { shown: doc.widgets.map((w) => ({ id: w.id, title: w.title })), hidden: doc.hidden.map((h) => h.id) };
}

/** Whether the column holds a hold of this card: an SQL instr() test, no JSON parse. */
export function columnHoldsCard(threadId, cardId) {
  if (typeof cardId !== 'string' || !cardId) return false;
  getDb();
  const row = prepare('SELECT instr(widgets, ?) AS at FROM ask_threads WHERE id = ?').get(`"card":${json(cardId)}`, threadId);
  return !!(row && row.at > 0);
}
