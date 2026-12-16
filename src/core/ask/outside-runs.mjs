// src/core/ask/outside-runs.mjs — chat flow C2 (docs/chat.md): a run whose task came from outside (a tracker task, a
// Git event, Watch PR, or a rerun or round of one) counts like the issue itself. The pure judgement is
// src/shared/chat-run-start.mjs (runRowFromOutside, threadReadOutside); this ties it to the pipelines rows, for the
// turn, the MCP child's verdict, a widget press, the next turn's outsideBefore and a run event's wake.
import { findPipelineRowById } from '../artifacts.mjs';
import { markReadOutside } from './store.mjs';
import { runRowFromOutside, threadReadOutside } from '../../shared/chat-run-start.mjs';

/**
 * Whether the run of this id came from outside. An id with no row is inside: the tool then answers "run not found",
 * so no run text is read. Any throw (the lookup, the walk) counts as outside: fail closed. → boolean
 */
export function runFromOutside(id, { find = findPipelineRowById } = {}) {
  if (typeof id !== 'string' || !id.trim()) return false;
  try {
    const row = find(id);
    if (!row) return false;
    return runRowFromOutside(row, find);
  } catch {
    return true;
  }
}

/** Whether this chat read outside content before: its mark, a stored outside tool block, or a stored read of a run
 *  from outside. → boolean */
export function chatReadOutside(thread, messages) {
  return threadReadOutside(thread, messages, { runFromOutside: (id) => runFromOutside(id) });
}

/** A run event of a run from outside wakes the chat with its words: mark the chat (C4). Whether it marked; a store
 *  error is swallowed (the run still counted). Never throws. */
export function markIfRunFromOutside(threadId, pipelineId, { mark = markReadOutside, find = findPipelineRowById } = {}) {
  if (!runFromOutside(pipelineId, { find })) return false;
  try { mark(threadId); } catch { /* best effort: the stored reply cannot recount a wake */ }
  return true;
}
