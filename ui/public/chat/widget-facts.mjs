// ui/public/chat/widget-facts.mjs — the browser's facts for a chat's bound widget rows (plan 02 C9, README S6). The
// column (widgets-column.mjs) names what its cards bind (`want`, from `bindTargets`) and reads `facts(kind, id)`
// while it paints: `undefined` while a fact loads, `null` when its target is gone, else the facts of
// src/shared/chat-widgets/facts.mjs. A run the tab holds is read from the live run store; one it does not hold is
// asked over REST once (D16), and again every `rehydrateMs` while it is not over. A finished run's steps come from the
// server, read once per terminal status: after a reload the tab holds the hello stub, with no steps. A run's files
// are one page of `GET /api/runs/:id/artifacts` (at most 200 rows; no paging in M2), read again `debounceMs` after an
// artifact, artifact-gone or done frame of that run. A frame of a wanted run calls `onChange` once per microtask; log
// frames never do. A failed read is asked again on its own, `rehydrateMs` later and backing off to 8 times that, and at
// once on `again()` (the column's reload). The items of a step that runs once per item (02-4) are
// `GET /api/runs/:id/tasks`, read when a step's count first appears and again when its total changes. A run sequence
// (02-4) is `GET /api/run-sequences/:id`, read again `debounceMs` after a `run-groups` poke and after a `done` or `error`
// frame of a member's run, found through a member → sequence index rebuilt from every answer; a member the tab holds
// reads its live run's state. No state in module scope.
import { snapshotFromState } from '../ask-run-card.mjs';
import { runFactsOf, stepFactsOf, fileFactsOf, groupFactsOf } from '../../../src/shared/chat-widgets/facts.mjs';
import { runModel } from '../../../src/shared/run-model.mjs';

const FILE_FRAMES = new Set(['artifact', 'artifact-gone', 'done']);
const MEMBER_FRAMES = new Set(['done', 'error']);
const tasksUrl = (id) => `/api/runs/${encodeURIComponent(id)}/tasks`;
const sequenceUrl = (id) => `/api/run-sequences/${encodeURIComponent(id)}`;
const runUrl = (id) => `/api/ask/runs/${encodeURIComponent(id)}`;
const filesUrl = (id) => `/api/runs/${encodeURIComponent(id)}/artifacts`;

/**
 * @param {{ runStore?: { get(runId), byPipeline(pid), subscribe(fn) }|null, fetch: Function, now?: () => number,
 *   onChange: () => void, debounceMs?: number, rehydrateMs?: number }} deps
 * @returns {{ facts(kind: string, id: string): any, want(targets: Array<{ kind: string, id: string }>): void,
 *   refOf(runId: string): object|null, again(): void, destroy(): void }}
 */
export function createWidgetFacts({ runStore = null, fetch, now = () => Date.now(), onChange, debounceMs = 400,
  rehydrateMs = 30000 }) {
  let destroyed = false;
  let wanted = new Map();        // `${kind}:${id}` → { kind, id }
  const rest = new Map();        // run id → { snap: undefined|null|object, runId, inflight, readFor, failedAt, fails, timer, retry }
  const files = new Map();       // run id → { value: undefined|null|array, inflight, again, failedAt, fails, timer, retry }
  const tasks = new Map();       // run id → { value: null|array, want, readFor, inflight, failedAt, fails, retry }
  const groups = new Map();      // sequence id → { view: undefined|null|object, inflight, again, failedAt, fails, timer, retry }
  let memberOf = new Map();      // a member's pipeline id → Set of sequence ids (Δ3), from the sequences' last answers
  let queued = false;

  const store = runStore && typeof runStore.byPipeline === 'function' ? runStore : null;
  const heldOf = (id) => (store ? store.byPipeline(id) : null) || null;
  const wants = (kind, id) => wanted.has(`${kind}:${id}`);
  const wantsRun = (id) => wants('run', id) || wants('steps', id);

  /** A failed read: asked again `rehydrateMs` later, doubling per failure up to 8 times that; no outside paint needed. */
  function failed(e, readAgain) {
    e.failedAt = now();
    e.fails += 1;
    clearTimeout(e.retry);
    e.retry = setTimeout(() => {
      e.retry = null;
      if (!destroyed && !e.inflight) readAgain();
    }, Math.min(rehydrateMs * 2 ** (e.fails - 1), rehydrateMs * 8));
  }
  function succeeded(e) {
    e.failedAt = null;
    e.fails = 0;
    clearTimeout(e.retry);
    e.retry = null;
  }
  const forget = (e) => { clearTimeout(e.timer); clearTimeout(e.retry); };

  function changed() {
    if (queued || destroyed) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (!destroyed) onChange();
    });
  }

  // ---- a run over REST (GET /api/ask/runs/:id) ----

  async function readRun(id, e) {
    e.inflight = true;
    const forStatus = e.want;
    let res;
    let body = null;
    try {
      res = await fetch(runUrl(id));
      if (res.ok) body = await res.json();
    } catch {
      res = null;
    }
    if (destroyed || rest.get(id) !== e) return;
    e.inflight = false;
    const snap = res && res.ok && body ? snapshotFromState(body.state, { now: now(), extras: body.extras || null }) : null;
    if (res && res.status === 404) {
      e.snap = null;
      succeeded(e);
    } else if (!snap) {
      // Offline, a refusal or no state: keep what is known; asked again later.
      failed(e, () => { if (rest.get(id) === e && wantsRun(id)) readRun(id, e); });
      return;
    } else {
      e.snap = snap;
      e.runId = body.live && typeof body.live.runId === 'string' ? body.live.runId : null;
      e.readFor = forStatus;
      succeeded(e);
      if (!snap.terminal) {
        clearTimeout(e.timer);
        e.timer = setTimeout(() => {
          e.timer = null;
          if (!destroyed && rest.get(e.id) === e && wantsRun(e.id) && !e.inflight) readRun(e.id, e);
        }, rehydrateMs);
      }
    }
    changed();
  }

  /** The REST entry of a run, read when nothing is known yet or when `forStatus` (a terminal status) is new. */
  function restRun(id, forStatus = null) {
    let e = rest.get(id);
    if (!e) {
      e = { id, snap: undefined, runId: null, inflight: false, readFor: null, want: null, failedAt: null, fails: 0, timer: null, retry: null };
      rest.set(id, e);
    }
    if (e.inflight) return e;
    const stale = e.snap === undefined || (forStatus && e.snap !== null && e.readFor !== forStatus);
    if (stale && e.failedAt == null) {   // after a failure the retry reads (or again())
      e.want = forStatus;
      readRun(id, e);
    }
    return e;
  }

  // ---- a run's files (one page of GET /api/runs/:id/artifacts) ----

  async function readFiles(id, e) {
    e.inflight = true;
    e.again = false;
    let res;
    let body = null;
    try {
      res = await fetch(filesUrl(id));
      if (res.ok) body = await res.json();
    } catch {
      res = null;
    }
    if (destroyed || files.get(id) !== e) return;
    e.inflight = false;
    if (res && res.status === 404) {
      e.value = null;
      succeeded(e);
    } else if (res && res.ok && body && Array.isArray(body.artifacts)) {
      e.value = fileFactsOf(body.artifacts.filter((a) => a && typeof a.relPath === 'string'));
      succeeded(e);
    } else {
      // Keep what is shown; asked again later.
      failed(e, () => { if (files.get(id) === e && wants('files', id)) readFiles(id, e); });
    }
    if (e.again) readFiles(id, e);   // a frame came while this read was out
    changed();
  }

  function fileEntry(id) {
    let e = files.get(id);
    if (!e) {
      e = { value: undefined, inflight: false, again: false, failedAt: null, fails: 0, timer: null, retry: null };
      files.set(id, e);
    }
    if (e.value === undefined && !e.inflight && !e.timer && e.failedAt == null) readFiles(id, e);
    return e;
  }

  function filesAgain(id) {
    const e = files.get(id);
    if (!e) return;
    clearTimeout(e.timer);
    e.timer = setTimeout(() => {
      e.timer = null;
      if (destroyed || files.get(id) !== e) return;
      if (e.inflight) e.again = true;
      else readFiles(id, e);
    }, debounceMs);
  }

  // ---- the items of a step that runs once per item (GET /api/runs/:id/tasks) ----

  /** The counts the run alone gives (`progressFacts.tasks`): a new one, or a new total, is a reason to read the tasks. */
  function countsOf(run) {
    return stepFactsOf(run).map((st, i) => (st.count ? `${i}:${st.count.total}` : '')).filter(Boolean).join(',');
  }

  async function readTasks(id, e) {
    e.inflight = true;
    const forCounts = e.want;
    let res;
    let body = null;
    try {
      res = await fetch(tasksUrl(id));
      if (res.ok) body = await res.json();
    } catch {
      res = null;
    }
    if (destroyed || tasks.get(id) !== e) return;
    e.inflight = false;
    if (res && res.status === 404) {
      e.value = [];
      e.readFor = forCounts;
      succeeded(e);
    } else if (res && res.ok && body && Array.isArray(body.tasks)) {
      e.value = body.tasks.filter((t) => t && typeof t.node === 'string' && typeof t.id === 'string');
      e.readFor = forCounts;
      succeeded(e);
    } else {
      failed(e, () => { if (tasks.get(id) === e && wants('steps', id)) readTasks(id, e); });
    }
    if (e.failedAt == null && e.readFor !== e.want) readTasks(id, e);   // a total changed while this read was out
    changed();
  }

  /** A run's steps, with the items of each step that runs once per item once its count is known. */
  function stepsOf(id, run) {
    const counts = countsOf(run);
    let e = tasks.get(id);
    if (counts) {
      if (!e) {
        e = { value: null, want: null, readFor: null, inflight: false, failedAt: null, fails: 0, retry: null };
        tasks.set(id, e);
      }
      e.want = counts;
      if (!e.inflight && e.readFor !== counts && e.failedAt == null) readTasks(id, e);
    }
    return stepFactsOf(run, { tasks: e ? e.value : null });
  }

  // ---- a run sequence (GET /api/run-sequences/:id) ----

  /** A member's state from the run the tab holds, else undefined (the sequence's stored word then). */
  function runState(run) {
    const held = typeof run === 'string' ? heldOf(run) : null;
    if (!held || !held.run) return undefined;
    try { return runModel(held.run).state; } catch { return undefined; }
  }

  function indexMembers() {
    const next = new Map();
    for (const [gid, e] of groups) {
      for (const m of (e.view && Array.isArray(e.view.members) ? e.view.members : [])) {
        if (!m || typeof m.run !== 'string' || !m.run) continue;
        if (!next.has(m.run)) next.set(m.run, new Set());
        next.get(m.run).add(gid);
      }
    }
    memberOf = next;
  }

  async function readGroup(id, e) {
    e.inflight = true;
    e.again = false;
    let res;
    let body = null;
    try {
      res = await fetch(sequenceUrl(id));
      if (res.ok) body = await res.json();
    } catch {
      res = null;
    }
    if (destroyed || groups.get(id) !== e) return;
    e.inflight = false;
    if (res && res.status === 404) {
      e.view = null;
      succeeded(e);
    } else if (res && res.ok && body && typeof body === 'object' && Array.isArray(body.members)) {
      e.view = body;
      succeeded(e);
    } else {
      failed(e, () => { if (groups.get(id) === e && wants('group', id)) readGroup(id, e); });
    }
    indexMembers();
    if (e.again) readGroup(id, e);   // a poke came while this read was out
    changed();
  }

  function groupEntry(id) {
    let e = groups.get(id);
    if (!e) {
      e = { view: undefined, inflight: false, again: false, failedAt: null, fails: 0, timer: null, retry: null };
      groups.set(id, e);
    }
    if (e.view === undefined && !e.inflight && !e.timer && e.failedAt == null) readGroup(id, e);
    return e;
  }

  function groupAgain(id) {
    const e = groups.get(id);
    if (!e) return;
    clearTimeout(e.timer);
    e.timer = setTimeout(() => {
      e.timer = null;
      if (destroyed || groups.get(id) !== e) return;
      if (e.inflight) e.again = true;
      else readGroup(id, e);
    }, debounceMs);
  }

  function groupFacts(id) {
    const e = groupEntry(id);
    if (e.view === undefined || e.view === null) return e.view;
    return groupFactsOf(e.view, { runState });
  }

  // ---- what the cards read ----

  function runFacts(id) {
    const held = heldOf(id);
    if (held) return runFactsOf({ id, title: held.title, run: held.run });
    const e = restRun(id);
    if (e.snap === undefined || e.snap === null) return e.snap;
    return runFactsOf({ id, title: e.snap.title, run: e.snap.run });
  }

  function stepFacts(id) {
    const held = heldOf(id);
    if (held && !held.terminal) return stepsOf(id, held.run);
    const status = held ? String(held.status || '') : null;
    const e = restRun(id, status);
    if (held) {
      // D16: the steps of a finished run are the server's, read for this terminal status.
      if (e.snap && e.readFor === status) return stepsOf(id, e.snap.run);
      // Until they come (or while their read fails), the steps the tab saw; never the hello stub's empty ledger,
      // which would read every step Skipped.
      if (Array.isArray(held.run && held.run.steps) && held.run.steps.length) return stepsOf(id, held.run);
      if (e.snap) return stepsOf(id, e.snap.run);   // read for an earlier status
      return e.snap === null ? null : undefined;
    }
    if (e.snap === undefined || e.snap === null) return e.snap;
    return stepsOf(id, e.snap.run);
  }

  function facts(kind, id) {
    if (destroyed || typeof id !== 'string') return undefined;
    if (kind === 'run') return runFacts(id);
    if (kind === 'steps') return stepFacts(id);
    if (kind === 'files') return fileEntry(id).value;
    if (kind === 'group') return groupFacts(id);
    return undefined;
  }

  function want(targets) {
    if (destroyed) return;
    const next = new Map();
    for (const t of Array.isArray(targets) ? targets : []) {
      if (t && typeof t.kind === 'string' && typeof t.id === 'string') next.set(`${t.kind}:${t.id}`, { kind: t.kind, id: t.id });
    }
    wanted = next;
    for (const [id, e] of rest) if (!wantsRun(id)) { forget(e); rest.delete(id); }
    for (const [id, e] of files) if (!wants('files', id)) { forget(e); files.delete(id); }
    for (const [id, e] of tasks) if (!wants('steps', id)) { forget(e); tasks.delete(id); }
    let gone = false;
    for (const [id, e] of groups) if (!wants('group', id)) { forget(e); groups.delete(id); gone = true; }
    if (gone) indexMembers();
    for (const { kind, id } of next.values()) facts(kind, id);   // start what is not loaded yet
  }

  /** Ask every failed read again now (the column's reload: the server may be back). */
  function again() {
    if (destroyed) return;
    for (const [id, e] of rest) {
      if (e.failedAt == null || e.inflight) continue;
      succeeded(e);
      if (wantsRun(id)) readRun(id, e);
    }
    for (const [id, e] of files) {
      if (e.failedAt == null || e.inflight) continue;
      succeeded(e);
      if (wants('files', id)) readFiles(id, e);
    }
    for (const [id, e] of tasks) {
      if (e.failedAt == null || e.inflight) continue;
      succeeded(e);
      if (wants('steps', id)) readTasks(id, e);
    }
    for (const [id, e] of groups) {
      if (e.failedAt == null || e.inflight) continue;
      succeeded(e);
      if (wants('group', id)) readGroup(id, e);
    }
  }

  /** The fullest reference known for `openRun`, or null. */
  function refOf(id) {
    const held = heldOf(id);
    const snap = rest.get(id)?.snap || null;
    if (!held && !snap) return null;
    const ref = { pipelineId: id };
    const runId = (held && held.runId) || rest.get(id)?.runId || null;
    const projectKey = (held && held.projectKey) || (snap && snap.projectKey) || null;
    const workspaceId = (held && held.workspaceId) || (snap && snap.workspaceId) || null;
    if (runId) ref.runId = runId;
    if (projectKey) ref.projectKey = projectKey;
    if (workspaceId) ref.workspaceId = workspaceId;
    return ref;
  }

  const unsubscribe = store && typeof store.subscribe === 'function' ? store.subscribe((runId, type) => {
    if (destroyed || type === 'log') return;
    if (type === 'run-groups') {
      let any = false;
      for (const id of groups.keys()) if (wants('group', id)) { groupAgain(id); any = true; }
      if (any) changed();
      return;
    }
    if (!runId || typeof store.get !== 'function') return;
    const snap = store.get(runId);
    const pid = snap && snap.pipelineId;
    if (!pid) return;
    if (FILE_FRAMES.has(type) && wants('files', pid)) filesAgain(pid);
    const seqs = memberOf.get(pid);
    if (seqs && MEMBER_FRAMES.has(type)) for (const gid of seqs) if (wants('group', gid)) groupAgain(gid);
    if (wantsRun(pid) || wants('files', pid) || seqs) changed();   // a member's live state repaints its row
  }) : null;

  return Object.freeze({
    facts,
    want,
    refOf,
    again,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const e of rest.values()) forget(e);
      for (const e of files.values()) forget(e);
      for (const e of tasks.values()) forget(e);
      for (const e of groups.values()) forget(e);
      rest.clear();
      files.clear();
      tasks.clear();
      groups.clear();
      memberOf = new Map();
      wanted = new Map();
      try { unsubscribe?.(); } catch { /* the store's own trouble */ }
    },
  });
}
