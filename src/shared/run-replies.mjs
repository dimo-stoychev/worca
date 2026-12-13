// src/shared/run-replies.mjs — the chat's own reply to a run event (plan 06 C14, D17; README S12). A woken turn may
// answer with nothing at all ("Reply in at most three sentences, or not at all"): such a reply is not drawn. Its cost
// stays in the chat's totals and the cost ledger.

/** Whether `row` carries the woken turn's quiet notice (`event: 'run'`, set by startRunEventTurn). */
function isRunEventRow(row) {
  return !!row && row.role === 'user' && Array.isArray(row.blocks)
    && row.blocks.some((b) => b && b.kind === 'notice' && b.synthetic === true && b.event === 'run');
}

/**
 * True for a finished assistant row with no text and no card, right after a woken turn's row: the panel leaves it out.
 * @param {object|null} row   the assistant row
 * @param {object|null} prev  the row before it in the transcript
 */
export function isSilentRunReply(row, prev) {
  if (!row || row.role !== 'assistant' || row.status !== 'done') return false;
  if (typeof row.text === 'string' && row.text.trim()) return false;
  if ((Array.isArray(row.blocks) ? row.blocks : []).some((b) => b && b.kind === 'card')) return false;
  return isRunEventRow(prev);
}
