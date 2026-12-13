// ui/public/chat/run-source.mjs — where a chat's line reads its run (chat flow plan C18): the run's identity from a
// card block (progressIdent), the reference every control is called with (runRefOf), and the run itself (resolveRun):
// this tab's own snapshot from the run store, with the server's facts of a finished run laid over it, else the server's
// (GET /api/ask/runs/:id). createRunSource keeps one run's REST read and its cadence: once while nothing is known, again
// every 30 s while the run goes on elsewhere, once per finished status, and once more when a `done` frame lands before
// results.json. It owns no timer: its owner calls tick() (the panel's one-second run tick). No state in module scope.
import { snapshotFromState, PROGRESS_CARD_TYPE } from '../ask-run-card.mjs';
import { isNoProjectRun } from '../run-kind.mjs';
import { NO_PROJECT_KEY, NO_PROJECT_NAME } from '../../../src/shared/no-project.mjs';

/** A run that goes on elsewhere is read again this often. */
export const RUN_REREAD_MS = 30_000;
/** A pipeline-id-keyed run link has no live UUID (D5). */
const PIPELINE_ID_RE = /^[0-9a-f]{8}$/;
/** The statuses whose results.json the run writes at its end (done always; stopped and error when something changed). */
const LATE_STATUS = new Set(['done', 'complete', 'completed', 'stopped', 'error']);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The persisted identity a card starts from. A track_run card names its run; a run proposal the person started names
 *  its live run, and its pipeline id arrives later (the run store, then the chat's run links, keyed by the card, so a
 *  resume cannot orphan it). A No project proposal has the reserved key and name until the first frame. */
export function progressIdent(block) {
  const card = (block && block.card) || {};
  const cardId = (block && block.id) || null;
  if (card.type === PROGRESS_CARD_TYPE) {
    return { cardId, pipelineId: card.pipelineId || null, runId: card.runId || null, projectKey: card.projectKey || null,
      workspaceId: card.workspaceId || null, title: card.title || '', label: card.label || '',
      ...(isObj(card.fix) ? { fix: card.fix } : {}),
      ...(isObj(card.feature) ? { feature: card.feature } : {}) };
  }
  const none = card.target === 'none';
  return { cardId, pipelineId: null, runId: (block && block.runId) || null, projectKey: none ? NO_PROJECT_KEY : (card.projectKey || null),
    workspaceId: card.workspaceId || null, title: card.title || card.brief || 'run', label: none ? NO_PROJECT_NAME : (card.workspaceName || card.projectName || '') };
}

/** The fullest reference to a run: the snapshot's ids first (a resume moves the live id), else the identity's; the
 *  project, the folder, the title, the branch and the status the stop dialog and the Runs page need. */
export function runRefOf(ident, snap) {
  const s = snap || {};
  const i = ident || {};
  return {
    runId: s.runId || i.runId || null,
    pipelineId: s.pipelineId || i.pipelineId || null,
    projectKey: s.projectKey || i.projectKey || null,
    workspaceId: s.workspaceId || i.workspaceId || null,
    projectDir: s.projectDir || '',
    title: s.title || i.title || '',
    branch: s.branch || '',
    status: s.status || '',
  };
}

/** Fold a chat run link into an identity: the first `state` reveals the pipeline id; a resume moves the live id. */
export function adoptLink(ident, link) {
  if (!ident || !isObj(link)) return;
  if (link.pipelineId) ident.pipelineId = link.pipelineId;
  if (link.runId && !PIPELINE_ID_RE.test(link.runId)) ident.runId = link.runId;
}

/**
 * The snapshot a line paints: the live lineage from the store (the pipeline id is the stable key; byPipeline picks the
 * live lineage when a superseded twin shares it), with the server's facts of a finished run laid over it; else the
 * server's own. The snapshot's ids are folded into `ident`.
 * @param {{store?:object|null, ident:object, rest?:object|null}} input
 * @returns {object|null}
 */
export function resolveRun({ store = null, ident, rest = null }) {
  let snap = null;
  if (store) {
    if (ident.pipelineId && typeof store.byPipeline === 'function') snap = store.byPipeline(ident.pipelineId);
    if (!snap && ident.runId && typeof store.get === 'function') snap = store.get(ident.runId);
  }
  if (!snap) return rest || null;
  if (snap.pipelineId && !ident.pipelineId) ident.pipelineId = snap.pipelineId;
  if (snap.runId) ident.runId = snap.runId;
  if (rest && rest.pipelineId && rest.pipelineId === snap.pipelineId) {
    // Finished: the persisted state is the truth. After a reload this tab's model of the run is the hello stub (status
    // only, no steps), so the server's snapshot paints the line, when it read THIS ending. A read taken before a resume
    // (`interrupted` is terminal too) must never paint over the new lineage's end.
    if (snap.terminal && rest.terminal && rest.status === snap.status) return { ...rest, runId: snap.runId, branch: snap.branch || rest.branch };
    return { ...snap, results: rest.results, artifacts: rest.artifacts, moreArtifacts: rest.moreArtifacts, artifactsTotal: rest.artifactsTotal,
      pr: rest.pr, prUnknown: rest.prUnknown, branch: snap.branch || rest.branch, rounds: rest.rounds, watch: rest.watch,
      labels: rest.labels ?? snap.labels, ...(rest.workMode ? { workMode: rest.workMode, changes: rest.changes } : {}) };
  }
  return snap;
}

/**
 * One run's source: the identity, the server's snapshot and the cadence of its reads.
 * @param {{store?:object|null, fetch?:Function|null, ident:object, now?:() => number, rereadMs?:number,
 *   onChange?:() => void}} deps  `onChange` runs after every read that settles (the owner repaints)
 * @returns {{ident:object, snap:() => object|null, read:() => Promise<void>, tick:(shown:boolean) => void,
 *   frame:(runId:string, type:string) => void, refresh:() => void, adopt:(link:object|null) => void, gone:boolean,
 *   answered:boolean, reading:boolean, destroy:() => void}}  `reading`: a read is out
 */
export function createRunSource({ store = null, fetch = null, ident, now = () => Date.now(), rereadMs = RUN_REREAD_MS, onChange = () => {} }) {
  const id = ident;
  let rest = null;          // the server's snapshot, once read
  let gone = false;         // the server answered 404 for this run
  let answered = false;     // a read came back with this run
  let reading = false;
  let again = false;        // a frame or an action landed while a read was out: read once more after it
  let nextAt = 0;           // the next due read of a run that goes on elsewhere
  let dead = false;
  const tried = new Set();  // `<pid>:<status>` and `<pid>:late`: the one-shot reads of a finished run

  const snap = () => resolveRun({ store, ident: id, rest });

  async function read() {
    const pid = id.pipelineId || null;
    const key = pid || id.runId;
    if (dead || !key || typeof fetch !== 'function') return;
    if (reading) { again = true; return; }
    reading = true;
    try {
      const res = await fetch(`/api/ask/runs/${encodeURIComponent(key)}`);
      if (res && res.status === 404) gone = !answered;
      else if (res && res.ok) {
        const body = await res.json();
        const state = body && body.state;
        // The envelope, not any 200: a stub that answers every URL must never paint a run.
        if (state && typeof state.status === 'string' && typeof state.id === 'string' && (!pid || state.id === pid)) {
          rest = snapshotFromState(state, { now: now(), extras: body.extras || null, live: body.live || null });
          answered = true;
          gone = false;
          if (!id.pipelineId) id.pipelineId = state.id;
          if (body.live && body.live.runId) id.runId = body.live.runId;
          tried.add(`${state.id}:${rest.status}`);
        }
      }
    } catch { /* offline: the line keeps its last words */ }
    reading = false;
    nextAt = now() + rereadMs;
    if (dead) return;
    onChange();
    if (again) { again = false; read(); }
  }

  /** A finished run's result facts (results.json, its pull request) are the server's: read once per finished status. */
  function settle() {
    const s = snap();
    if (!s || !s.terminal || !id.pipelineId) return;
    const key = `${id.pipelineId}:${s.status}`;
    if (!tried.has(key)) { tried.add(key); read(); }
  }

  /** The one-second cadence, for a line on screen: a run this tab gets no frames for is read every rereadMs; a finished
   *  run whose facts did not make it (a read that raced results.json) is read ONE more time, never polled. */
  function tick(shown = true) {
    if (dead || !shown) return;
    const s = snap();
    if (s && s.source === 'live' && !s.terminal) return;
    if (!(id.pipelineId || id.runId) || now() < nextAt) return;
    if (!(s && s.terminal)) { read(); return; }
    const late = `${id.pipelineId}:late`;
    if (id.pipelineId && LATE_STATUS.has(String(s.status || '')) && !s.results && !tried.has(late)) { tried.add(late); read(); }
  }

  /** A store frame of any run: a `done` (results.json comes after it) and, for a finished run with no project, an
   *  `artifact` (its work/ files are indexed at teardown) re-arm the one-shot read. */
  function frame(runId, type) {
    if (dead || runId !== id.runId) return;
    if (type === 'done') { tried.clear(); if (reading) again = true; }
    if (type === 'artifact') {
      const s = snap();
      if (s && s.terminal && isNoProjectRun(s)) { tried.clear(); if (reading) again = true; }
    }
  }

  /** An action of the person (a stop, a new round, a pull request's change): read again now, and once more when a read
   *  already out may predate it. */
  function refresh() {
    if (dead) return;
    tried.clear();
    nextAt = 0;
    if (reading) again = true;
    else read();
  }

  return {
    ident: id,
    snap,
    read,
    settle,
    tick,
    frame,
    refresh,
    adopt: (link) => adoptLink(id, link),
    get gone() { return gone && !snap(); },
    get answered() { return answered; },
    get reading() { return reading; },
    destroy() { dead = true; },
  };
}
