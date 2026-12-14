// src/core/chat-widgets/readers.mjs — the real readers of the server's widget check (plan 01 C4, README S5).
//
// `checkWidgetTargets` (targets.mjs) asks them whether what a row binds or opens, and what a button proposes, is there
// and in this chat's reach. Any run of the install is in a chat's reach (get_run's rule), unless it is deleted or a
// test try; an attachment only in its own chat. An id of the wrong form is simply not there (D5: bind_missing). A
// button's proposal is checked as the tool checks it, with no turn: checkThreadProposal (S9), `turn: null`.
import { findPipelineRowById, resolveIndexedArtifactFileForRow } from '../artifacts.mjs';
import { getAttachment } from '../ask/store.mjs';
import { checkThreadProposal } from '../ask/proposal-check.mjs';
import { readRunSequence } from '../run-sequences.mjs';

/** A run's pipeline id: 8 hex digits (README S3). */
export const RUN_ID_RE = /^[0-9a-f]{8}$/;
/** A run sequence's id (S16). */
export const SEQ_ID_RE = /^seq_[0-9a-f]{12}$/;
const ATTACHMENT_ID_RE = /^att_[0-9a-f]{8}$/;

/** The run's row, or null when the id is not a run id, or the run is missing, deleted or a test try. */
function reachableRun(id) {
  if (typeof id !== 'string' || !RUN_ID_RE.test(id)) return null;
  const row = findPipelineRowById(id);
  return row && !row.deleted_at && !row.is_test ? row : null;
}

/**
 * @param {{ viewer?: string|null }} [opts]  the chat's reader, handed to the proposal check
 * @returns {{ run(id: string): boolean, artifact(run: string, path: string): Promise<boolean>,
 *   attachment(threadId: string, id: string): boolean, sequence(id: string): boolean,
 *   proposal(threadId: string, tool: string, input: object): Promise<{ ok: boolean, errors?: string[] }> }}
 */
export function widgetTargetReaders({ viewer = null } = {}) {
  return {
    run: (id) => !!reachableRun(id),
    async artifact(run, path) {
      const row = reachableRun(run);
      if (!row || typeof path !== 'string' || !path) return false;
      try {
        const hit = await resolveIndexedArtifactFileForRow(row, path);
        // The resolver falls back to the longest suffix match: a row opens exactly the file it names (S3).
        return !!hit && hit.rel === path;
      } catch { return false; }
    },
    attachment: (threadId, id) => typeof id === 'string' && ATTACHMENT_ID_RE.test(id) && !!getAttachment(threadId, id),
    sequence: (id) => typeof id === 'string' && SEQ_ID_RE.test(id) && readRunSequence(id) !== null,
    async proposal(threadId, tool, input) {
      const r = await checkThreadProposal({ threadId, tool, input, viewer, turn: null });
      return r.ok ? { ok: true } : { ok: false, errors: r.errors };
    },
  };
}
