// Thread modes that belong to a surface of their own: a composer chat (the Workflows editor). Such a thread is closed to
// the browser extension and is in no Chat list, page, count or search. A thread with no mode (null) is a plain chat; a
// chat with a design is a plain chat too (docs/design.md "In the chat": its design points at it, designs.thread_id).
// No imports: the store, the routes and the server read it.

/** The modes a thread can carry. Constants only: the store builds its "not in" list from them. */
export const SURFACE_MODES = Object.freeze(['composer']);

/** True for a mode that keeps its thread away from the extension and out of the Chat lists. */
export function isSurfaceMode(mode) {
  return typeof mode === 'string' && SURFACE_MODES.includes(mode);
}

/** The helper calls a turn may make: the title and the follow-up suggestions. An event turn (synthetic) makes neither.
 *  A person's turn titles the chat while its title is still automatic (NULL, `titleWasAuto`), whatever rows came
 *  before it: a link's scope notice or a scope divider can take seq 1, so the row seq is no input, and a chat left
 *  untitled is titled on its next message (from that message). The turn's `setThreadTitle(…, { onlyIf: null })` keeps a
 *  title the person or the design gave. `firstTurn` is the turn's name for "this turn titles the chat". */
export function turnHelperFlags({ synthetic = false, titleWasAuto = false } = {}) {
  return {
    firstTurn: !synthetic && !!titleWasAuto,
    suggest: !synthetic,
  };
}
