// src/core/design/chat-thread.mjs
// A design's chat (P5): a plain ask thread its designs point at (designs.thread_id). A chat can hold several designs,
// and one is ACTIVE (ask_threads.active_design_id, else the chat's newest): the tools, the [design chat] block and the
// Design tab act on it. The design start makes the chat untitled, with its scope taken from the design row
// (L5.4): its first message titles it as any chat's does, and the design keeps the name from its brief (no model names
// a design, L6.13). A chat that asked for a design (start_design) is that chat itself, and the new design becomes its
// active one. Also the chat's share of a design's total (builds plus chat), the design's scope for a turn, and the
// models a build of this design would spawn.

import { getDb, tx } from '../db.mjs';
import { createThread, getThread, updateThread, setActiveDesign } from '../ask/store.mjs';
import { resolveDesignModel } from './spawn-options.mjs';
import { getDesign, latestBuild, updateDesign, OPEN_BUILD_STATUSES } from './store.mjs';
import { DESIGN_ID_RE } from './ids.mjs';
import { existsSync } from 'node:fs';
import { designWorkDir } from './paths.mjs';

/**
 * Makes the design's thread, scoped to the design's project or to No project, so the first message finds the scope
 * already right. `titled`: named after the design (a design whose chat is gone gets one back); false leaves it untitled
 * for its first message's title call (the design start).
 * @param {{ design: { title: string, projectKey?: string|null }, by?: string|null, titled?: boolean }} opts
 * @returns {object} the thread as the store reads it
 */
export function createDesignThread({ design, by = null, titled = true }) {
  const thread = createThread({ title: titled ? String(design.title).slice(0, 120) : null, createdBy: by });
  const context = design.projectKey ? { pinned: true, projectKey: design.projectKey } : { pinned: false };
  return updateThread(thread.id, { context });
}

/** The chat's ACTIVE design: the stored pick (ask_threads.active_design_id) while that design is still the chat's,
 *  else the chat's newest design, else null. ask/store.mjs LIST_FACTS_SQL reads `design_id` by the same rule. */
export function designIdForThread(threadId) {
  if (typeof threadId !== 'string' || !threadId) return null;
  return getDb().prepare(`SELECT COALESCE(
      (SELECT d.id FROM designs d JOIN ask_threads t ON t.active_design_id = d.id WHERE t.id = ? AND d.thread_id = ?),
      (SELECT d.id FROM designs d WHERE d.thread_id = ? ORDER BY d.created_at DESC, d.id DESC LIMIT 1)) AS id`)
    .get(threadId, threadId, threadId)?.id ?? null;
}

/** Every design of the chat, oldest first. */
export function designIdsForThread(threadId) {
  return designsForThread(threadId).map((d) => d.id);
}

/** The chat's designs, oldest first, as the switch menu and the [design chat] block list them. `title` is the raw
 *  stored title: every consumer cleans it or sets it as text. */
export function designsForThread(threadId) {
  if (typeof threadId !== 'string' || !threadId) return [];
  return getDb().prepare('SELECT id, title, kind FROM designs WHERE thread_id = ? ORDER BY created_at, id').all(threadId)
    .map((r) => ({ id: r.id, title: r.title, kind: r.kind }));
}

/** A design tool's or a parent action's TARGET in chat `threadId`: the active design when `designId` is absent
 *  (undefined, null or ''), else that id when it is a design of this chat. */
export function selectThreadDesign(threadId, designId) {
  if (designId === undefined || designId === null || designId === '') {
    const id = designIdForThread(threadId);
    return id ? { ok: true, id } : { ok: false, code: 'NO_DESIGN', error: 'this chat has no design' };
  }
  if (typeof designId !== 'string' || !DESIGN_ID_RE.test(designId)) {
    return { ok: false, code: 'BAD_INPUT', error: 'designId must be a design id (d_ and 12 hex digits)' };
  }
  if (!designIdsForThread(threadId).includes(designId)) {
    return { ok: false, code: 'NOT_IN_CHAT', error: `design ${designId} is not a design of this chat` };
  }
  return { ok: true, id: designId };
}

/** D6 per chat: the first design of the chat (oldest first) whose latest build is open (paused counts), skipping
 *  `exceptDesignId`, as `{designId, title, build}`; else null. */
export function openBuildInThread(threadId, { exceptDesignId } = {}) {
  for (const d of designsForThread(threadId)) {
    if (d.id === exceptDesignId) continue;
    const build = latestBuild(d.id);
    if (build && OPEN_BUILD_STATUSES.includes(build.status)) return { designId: d.id, title: d.title, build };
  }
  return null;
}

/** Points design `designId` at chat `threadId` and makes it the chat's active design, in one transaction: a missing
 *  thread throws 'thread not found' and leaves the design as it was. tx() does not nest: never call this inside one.
 *  Every path that points a design at a chat uses it. The updated design row. */
export function attachDesignToThread(designId, threadId) {
  return tx(() => {
    const design = updateDesign(designId, { threadId });
    if (!setActiveDesign(threadId, designId)) throw new Error('thread not found');
    return design;
  });
}

/** The folder a chat's tools (Terminal, Files, Browser) work in when the chat has no project: its design's own
 *  work folder (sections, tokens, shell), or null for no design or one not built yet. The tool panel's chatToolFolder
 *  shape. */
export function designToolFolder(threadId) {
  const id = designIdForThread(threadId);
  const d = id ? getDesign(id) : null;
  const dir = d ? designWorkDir(id) : '';
  return dir && existsSync(dir) ? { dir, label: `Design · ${d.title || 'Untitled'}`, projectKey: null, worktree: false, design: true } : null;
}

/** What the design's chat has spent so far: 0 for no thread or a thread that is gone. */
export function chatSpendUsd(threadId) {
  return threadId ? getThread(threadId)?.totals.costUsd ?? 0 : 0;
}

/** The chat's scope, from the design row: its project, else null (No project). */
export function designScope(designId) {
  const k = getDesign(designId)?.projectKey;
  return k ? { projectKey: k } : null;
}

/** The distinct models a build of `design` spawns (lead and builder on the design's engine, its own picks first), as
 *  P2's continue check builds them. */
export function designBuildModels(design) {
  const engine = design?.engine ?? 'claude';
  return [...new Set(['lead', 'builder'].map((r) => resolveDesignModel(r, { engine, design }).model).filter(Boolean))];
}
