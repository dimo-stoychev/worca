// src/core/chat-widgets/server-facts.mjs — the server's side of a widget's facts (plan 01 C6, README S6, D11).
//
// It reads the database only, builds what plan 02's builders take (src/shared/chat-widgets/facts.mjs), and calls them:
// it maps nothing itself, so `get_widgets`, the column's order and the screen work a run out with one mapper. It does
// not know a run's open question (that lives in memory), so a step waiting on the person reads "Working" here; the
// tier is the same. It imports nothing from the browser's code.
//
// `serverFacts` answers as `widgetView`'s `facts(kind, id)` does: `undefined` (not loaded), `null` (gone) or the facts.
// It is synchronous, so `tierOfFor` can run inside the store's transaction; a run's files need an index read, so
// they are only loaded by `loadServerFacts`.
import { findPipelineRowById, readPipelineStateById, readPrState, listTasks, listRunArtifacts } from '../artifacts.mjs';
import { runPrUnknown, runModelFor } from '../run-status.mjs';
import { readRunSequence } from '../run-sequences.mjs';
import { runFactsOf, stepFactsOf, fileFactsOf, taskEntryOf, groupFactsOf } from '../../shared/chat-widgets/facts.mjs';
import { bindTargets, widgetView, widgetTier } from '../../shared/chat-widgets/view.mjs';

/** A run's 8-hex pipeline id (README S3). */
const RUN_ID_RE = /^[0-9a-f]{8}$/;
/** A run sequence's id (S16). */
const SEQ_ID_RE = /^seq_[0-9a-f]{12}$/;
/** As many files as the browser's reader shows (02-2b). */
const FILES_LIMIT = 200;

/** The run's row and raw run, or null when it is missing, deleted or a test try. */
function runOf(id) {
  if (typeof id !== 'string' || !RUN_ID_RE.test(id)) return null;
  const row = findPipelineRowById(id);
  if (!row || row.deleted_at || row.is_test) return null;
  const state = readPipelineStateById(id);
  if (!state) return null;
  const pr = readPrState(id);
  return { row, run: { ...state, pr, prUnknown: !pr && runPrUnknown(id) } };
}

/**
 * The raw run `runModel` reads, as `runModelFor` builds it (src/core/run-status.mjs).
 * @param {string} id  a run's pipeline id
 * @returns {object|null}  null for a missing, deleted or test-try run
 */
export function rawRunOf(id) {
  const hit = runOf(id);
  return hit ? hit.run : null;
}

/**
 * @param {'run'|'steps'|'files'|'group'} kind
 * @param {string} id
 * @returns {*} the facts; null for a target that is gone; undefined for files (loaded by loadServerFacts only)
 */
export function serverFacts(kind, id) {
  if (kind === 'group') {
    const view = typeof id === 'string' && SEQ_ID_RE.test(id) ? readRunSequence(id) : null;
    return view ? groupFactsOf(view, { runState: (pid) => runModelFor(pid)?.state }) : null;
  }
  if (kind !== 'run' && kind !== 'steps' && kind !== 'files') return undefined;
  const hit = runOf(id);
  if (!hit) return null;
  if (kind === 'files') return undefined;
  if (kind === 'run') return runFactsOf({ id, title: hit.row.title, run: hit.run });
  return stepFactsOf(hit.run, { tasks: listTasks(id).map(taskEntryOf) });
}

/**
 * Every target the widgets bind, files too, read now.
 * @param {object[]} widgets
 * @returns {Promise<(kind: string, id: string) => *>}  a `facts` for widgetView; a target no widget binds answers as
 *   serverFacts does (so its files read as not loaded)
 */
export async function loadServerFacts(widgets) {
  const loaded = new Map();
  for (const widget of Array.isArray(widgets) ? widgets : []) {
    for (const { kind, id } of bindTargets(widget)) {
      const key = `${kind}:${id}`;
      if (loaded.has(key)) continue;
      if (kind !== 'files') { loaded.set(key, serverFacts(kind, id)); continue; }
      const hit = runOf(id);
      if (!hit) { loaded.set(key, null); continue; }
      const rows = await listRunArtifacts(id, { browsableOnly: true, limit: FILES_LIMIT });
      loaded.set(key, fileFactsOf(rows.filter((r) => r && typeof r.relPath === 'string')));
    }
  }
  return (kind, id) => {
    const key = `${kind}:${id}`;
    return loaded.has(key) ? loaded.get(key) : serverFacts(kind, id);
  };
}

/**
 * The tier the column orders by (W38), from the server's own facts.
 * @param {{ holds?: object }} doc  the widget document being written
 * @returns {(widget: object) => 1|2|3}
 */
export function tierOfFor(doc) {
  const holds = (doc && doc.holds) || {};
  return (widget) => widgetTier(widgetView(widget, serverFacts, { holds }));
}
