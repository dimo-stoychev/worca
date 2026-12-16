// ui/public/chat/widgets-layout.mjs — where a chat's widgets go (plan 02 C10, README S8): a column beside the
// conversation while the conversation keeps WIDGETS_MIN_CONVO, else one chip above the message box. The width rule is
// pure: the column measures the page and asks this. The one place of the width rule's numbers (D12; README question 4).
// Also the person's closed chats (D15, W46), kept in the browser under WIDGETS_KEY; the head's button is the only writer.

/** The room the column takes beside the conversation: its own 306px (a 288px card, 9px in at each side) and the
 *  14px of the conversation's scrollbar at its right. The CSS's sizes are pinned equal to it. */
export const WIDGETS_COLUMN_W = 320;
/** The width the conversation keeps beside the column (README question 4). */
export const WIDGETS_MIN_CONVO = 480;
/** A phone is a window this wide or less (plan 02 contract change 7). */
export const WIDGETS_PHONE_MAX = 760;
/** The browser's list of the chats where the person closed the cards: `{ "v": 1, "closed": [threadId, …] }`. */
export const WIDGETS_KEY = 'worca-cc.chat.widgets';
/** The list keeps the newest this many. */
export const WIDGETS_CLOSED_MAX = 200;

/**
 * Column or chip.
 * @param {{ count: number, thread: string|null, pageW: number, chatsW?: number, winW: number, dock?: boolean,
 *   closed?: boolean }} m  `count` the run groups (the runs the chat follows, chat flow C11) plus the widgets shown; `thread` the open chat; `pageW` the Chat page's width; `chatsW`
 *   the open Chats list's; `winW` the window's; `dock` the side column; `closed` the person closed the cards in this
 *   chat
 * @returns {'none'|'column'|'chip'}
 */
export function widgetsMode({ count, thread, pageW, chatsW = 0, winW, dock = false, closed = false }) {
  if (!(count > 0) || !thread) return 'none';
  if (winW <= WIDGETS_PHONE_MAX || dock || closed) return 'chip';
  return pageW - chatsW - WIDGETS_COLUMN_W >= WIDGETS_MIN_CONVO ? 'column' : 'chip';
}

// A storage that throws (private mode) or none at all: the list lives in memory for this page, one per storage.
const memory = new WeakMap();
const NO_STORAGE = {};
const memKey = (storage) => (storage && typeof storage === 'object' ? storage : NO_STORAGE);

/** The ids in a stored value; anything unreadable is none. */
function parseClosed(raw) {
  if (typeof raw !== 'string' || !raw) return [];
  let v;
  try { v = JSON.parse(raw); } catch { return []; }
  const list = v && typeof v === 'object' && Array.isArray(v.closed) ? v.closed : [];
  return list.filter((id) => typeof id === 'string' && id).slice(-WIDGETS_CLOSED_MAX);
}

/**
 * The chats where the person closed the cards, oldest first.
 * @param {Storage|null} storage
 * @returns {string[]}
 */
export function readClosed(storage) {
  const key = memKey(storage);
  if (memory.has(key)) return [...memory.get(key)];
  try {
    return parseClosed(storage.getItem(WIDGETS_KEY));
  } catch {
    return [];
  }
}

/**
 * Close or open the cards of one chat. A closed chat goes last (the newest); the list keeps WIDGETS_CLOSED_MAX.
 * @param {Storage|null} storage
 * @param {string} threadId
 * @param {boolean} closed
 * @returns {string[]} the list now
 */
export function setClosed(storage, threadId, closed) {
  const list = readClosed(storage).filter((id) => id !== threadId);
  if (closed && typeof threadId === 'string' && threadId) list.push(threadId);
  const next = list.slice(-WIDGETS_CLOSED_MAX);
  const key = memKey(storage);
  if (!memory.has(key)) {
    try {
      storage.setItem(WIDGETS_KEY, JSON.stringify({ v: 1, closed: next }));
      return next;
    } catch { /* private mode, or no storage: keep it in memory from now on */ }
  }
  memory.set(key, next);
  return next;
}
