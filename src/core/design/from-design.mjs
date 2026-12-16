// src/core/design/from-design.mjs
// A new design made from an earlier design of the same chat ("a video of that page", start_design's `fromDesignId`):
// its first build gets the earlier design's newest kept version as input, copied into its own `work/.from/`. A dot
// folder, because dot names are the engine's: snapshots, writeDist and export skip them, so the copy is never served,
// shipped, exported or kept in a version, and a design made from one made from another never nests copies. Nothing is
// stored: no column, no design field, no file outside `work/.from/`.

import { givenId } from '../ask/design-payload.mjs';
import { selectThreadDesign } from './chat-thread.mjs';
import { getDesign } from './store.mjs';
import { copyLatestVersionInto } from './versions.mjs';

/** The copy's caps: it is synchronous, on the server's loop, so they bound the stall; the rest is left out and counted. */
export const FROM_DESIGN_LIMITS = Object.freeze({ files: 500, bytes: 64 * 1024 * 1024 });
/** The folder of the new design's work/ the earlier design's files are copied into. */
export const FROM_DIR = '.from';

const gone = (targetId) => console.warn(`[worca-design] ${targetId}: the design it builds on is gone; built without its files`);

/**
 * Copies design `sourceId`'s newest kept version into design `targetId`'s `work/.from/`, synchronously: checked again
 * here with no await between the check and the copy (another design of chat `threadId` that still exists).
 * @param {{ threadId: string, sourceId: string, targetId: string }} opts
 * @returns {{ title: string, kind: string, entries: string[], skipped: number } | null} null (logged) when the source is
 *   gone, left the chat or keeps no version any more. Any other copy error is thrown with `err.refusal` (the chat's
 *   words) and `err.label` (the log's) for startHeldRound.
 */
export function copyFromDesign({ threadId, sourceId, targetId }) {
  const id = givenId(sourceId);
  const source = id && id !== targetId && selectThreadDesign(threadId, id).ok ? getDesign(id) : null;
  if (!source) {
    gone(targetId);
    return null;
  }
  let out;
  try {
    out = copyLatestVersionInto({ sourceId: id, targetId, parts: [FROM_DIR], limits: FROM_DESIGN_LIMITS });
  } catch (err) {
    if (err?.status === 404) {
      gone(targetId);
      return null;
    }
    const e = err instanceof Error ? err : new Error(String(err));
    throw Object.assign(e, { refusal: 'Could not copy the files of the design it builds on: try again.', label: `copying the files of ${id}` });
  }
  if (!out) {
    gone(targetId);
    return null;
  }
  if (out.skipped > 0) console.warn(`[worca-design] ${targetId}: ${out.skipped} files of ${id} left out of .from (over ${FROM_DESIGN_LIMITS.files} files or ${FROM_DESIGN_LIMITS.bytes} bytes)`);
  return { title: source.title, kind: source.kind, entries: out.entries, skipped: out.skipped };
}
