// src/core/chat-source-branch-gate.mjs — "Chat runs: source branch": the ONE gate that decides which git targets of a
// chat run card have no branch while their mode is `require`, and which ones start from the project's Fixed branch.
// The proposal check (`require`, `fixed`), the POST /api/run guard, the run sequence card's door (POST /api/run-sequences)
// and GET /api/run-defaults (through cardBranchGate) all read it, so card, proposal and server cannot disagree.
import { mapWithCap } from './fanout.mjs';
import { basename } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { chatSourceBranchMode } from './settings-cascade.mjs';
import { workModeForStart } from './project-kind.mjs';
import { gitAvailable } from './git-available.mjs';
import { isGitRepo as realIsGitRepo, readWorkspace, WORKSPACE_KEY_RE, primeGitRepoFacts } from './workspaces.mjs';
import { normalizeProjectPath, getProjectByPath } from './projects.mjs';
import { projectKey } from './store.mjs';
import { isValidSourceRef } from './worktree.mjs';
import { resolveSourceRef } from './git-sync.mjs';
import { effectiveSyncSettings } from './project-sync.mjs';
import { DEFAULT_CHAT_SOURCE_BRANCH, SOURCE_BRANCH_TEXT, fixedBranchMissing, fixedBranchUnchecked, quoteName } from '../shared/chat-source-branch.mjs';

// A throwing read is the default (Auto (HEAD)): a database failure is not a missing branch.
const DEFAULT_READ = Object.freeze({ mode: DEFAULT_CHAT_SOURCE_BRANCH, source: 'default', branch: null });
const named = (value) => typeof value === 'string' && value.trim() !== '';

function withDefaults(deps = {}) {
  const gitOn = deps.gitOn || gitAvailable;
  return {
    gitOn,
    // An unregistered target (no row) reads the cascade with no project: the default.
    modeOf: deps.modeOf || ((key) => chatSourceBranchMode(key ? { projectKey: key } : null)),
    // The Start rule: a registered Folder project, or any target while git is missing, runs as Folder.
    workModeOf: deps.workModeOf || ((t) => workModeForStart({ projectDir: t.path }, { getProjectByPath: () => t.row || null, gitAvailable: gitOn })),
    isGitRepo: deps.isGitRepo || realIsGitRepo,
  };
}
const safeMode = (d, key) => { try { return d.modeOf(key) || DEFAULT_READ; } catch { return DEFAULT_READ; } };
function isGitTarget(d, t) {
  try { return !!d.gitOn() && d.workModeOf(t) === 'git' && !!d.isGitRepo(t.path); } catch { return false; }
}

/** The git targets of `targets` with no card-wide branch and no own branch, read with their mode. */
function branchless(targets, branches, deps, wanted) {
  const { sourceBranch, sourceBranchByKey } = branches && typeof branches === 'object' ? branches : {};
  if (!Array.isArray(targets) || named(sourceBranch)) return [];
  const d = withDefaults(deps);
  const byKey = sourceBranchByKey && typeof sourceBranchByKey === 'object' ? sourceBranchByKey : {};
  const out = [];
  for (const t of targets) {
    if (!t || named(byKey[t.key])) continue;
    const read = safeMode(d, t.row ? t.key : null);
    if (read.mode !== wanted || !isGitTarget(d, t)) continue;
    out.push({ t, read });
  }
  return out;
}

/**
 * The git targets with no card-wide branch, no own branch and the mode `require` (the chat must ask).
 * @param {Array<{key: string, name: string, path: string, row: object|null}>} targets
 * @param {{sourceBranch?: string, sourceBranchByKey?: Record<string, string>}} branches
 * @returns {Array<{key: string, name: string, mode: string, source: string}>} never throws
 */
export function branchNeeds(targets, branches, deps = {}) {
  return branchless(targets, branches, deps, 'require').map(({ t, read }) => ({ key: t.key, name: t.name, mode: read.mode, source: read.source }));
}

/**
 * The git targets with no card-wide branch, no own branch and the mode `fixed`: each with the stored fixed branch (or null).
 * @returns {Array<{key: string, name: string, path: string, branch: string|null}>} never throws
 */
export function fixedSources(targets, branches, deps = {}) {
  return branchless(targets, branches, deps, 'fixed').map(({ t, read }) => ({ key: t.key, name: t.name, path: t.path, branch: read.branch || null }));
}

/**
 * The refusal of fixed entries whose stored branch is gone, or null. `resolveRef(entry)` is the injected
 * resolveSourceRef call ({ ok, remoteOnly } | { ok: false, kind }); a throwing resolve counts as 'stale' (remote unreachable).
 * A stale single project falls through to the Start pre-check; a stale workspace member is refused (the harness would fall back).
 * @returns {Promise<null | {error: string, code: string, members: string[], branch: string|null}>}
 */
export async function fixedSourceRefusal(entries, { workspace = false, resolveRef } = {}) {
  const missing = [];
  const unchecked = [];
  const list = Array.isArray(entries) ? entries : [];
  // Members are checked side by side (capped), so slow remotes do not add up.
  const answers = await mapWithCap(list, 4, async (entry) => {
    if (!entry.branch) return null;
    try { return await resolveRef(entry); } catch { return { ok: false, kind: 'stale' }; }
  });
  for (const [i, entry] of list.entries()) {
    if (!entry.branch) { missing.push(entry); continue; }
    const r = answers[i];
    if (r && r.ok) continue;
    if (r && r.kind === 'stale') { if (workspace) unchecked.push(entry); continue; }
    missing.push(entry);
  }
  if (missing.length) {
    const first = missing[0];
    const error = first.branch ? fixedBranchMissing(first.branch) : SOURCE_BRANCH_TEXT.fixedNone;
    return { error: workspace ? `${quoteName(first.name)}: ${error}` : error, code: 'source-branch-fixed-missing', members: missing.map((m) => m.key), branch: first.branch };
  }
  if (unchecked.length) {
    const first = unchecked[0];
    return { error: `${quoteName(first.name)}: ${fixedBranchUnchecked(first.branch)}`, code: 'source-branch-fixed-missing', members: unchecked.map((m) => m.key), branch: first.branch };
  }
  return null;
}

/** GET /api/run-defaults' `chatSourceBranch`: the first target's mode (a project) or the default (a workspace). */
export function cardBranchGate(targets, deps = {}) {
  const d = withDefaults(deps);
  const list = Array.isArray(targets) ? targets : [];
  const first = list[0];
  const { mode, source, branch } = safeMode(d, first && !first.member && first.row ? first.key : null);
  return { mode, source, branch: branch || null, needs: branchNeeds(list, {}, deps) };
}

/** POST /api/run's 400 body for branchNeeds entries: the card's hint sentence, the code and the members' keys. */
export function sourceBranchRefusal(needs, { workspace = false } = {}) {
  return { error: workspace ? SOURCE_BRANCH_TEXT.members(needs.map((n) => n.name)) : SOURCE_BRANCH_TEXT.pick,
    code: 'source-branch-required', members: needs.map((n) => n.key) };
}

/**
 * The `resolveRef` the Start doors pass to chatCardBranchGate: does a Fixed branch entry ({ path, key, branch }) name
 * a branch? One git call when it exists locally; only a miss asks the project's sync remote. A tag or commit id of
 * that name is not a branch ({ ok: false }).
 */
export async function fixedBranchRef(e) {
  if (await isValidSourceRef(e.path, `refs/heads/${e.branch}`)) return { ok: true };
  const r = await resolveSourceRef(e.path, e.branch, { remote: effectiveSyncSettings(e.key).remote });
  return r && r.ok && !r.remoteOnly ? { ok: false } : r;
}

/**
 * POST /api/run for a chat card with no `after` chain, and the run sequence card's door: the 400 body when a git target needs a branch (`require`) or its
 * Fixed branch is gone, else null. Fixed targets with no branch are FILLED into the body (sourceBranch, or
 * sourceBranchByKey per member), so the stored ticket and the run carry the name; a named branch is never replaced.
 */
export async function chatCardBranchGate(body, { workspace = false, resolveRef } = {}) {
  const targets = await targetsForBody(body);
  const needs = branchNeeds(targets, body);
  if (needs.length) return sourceBranchRefusal(needs, { workspace });
  const fixed = fixedSources(targets, body);
  if (!fixed.length) return null;
  const refusal = await fixedSourceRefusal(fixed, { workspace, resolveRef });
  if (refusal) return refusal;
  if (workspace) body.sourceBranchByKey = { ...(body.sourceBranchByKey && typeof body.sourceBranchByKey === 'object' ? body.sourceBranchByKey : {}), ...Object.fromEntries(fixed.map((e) => [e.key, e.branch])) };
  else body.sourceBranch = fixed[0].branch;
  return null;
}

const isDir = (p) => { try { return existsSync(p) && statSync(p).isDirectory(); } catch { return false; } };
const target = (path, key, extra = {}) => {
  const row = getProjectByPath(path);
  return { key: key || row?.key || projectKey(path), name: row?.name || basename(path), path, row, ...extra };
};

/** The targets of a /api/run or run-defaults body. [] for noProject, an unknown workspace or an unresolvable dir. */
export async function targetsForBody(body) {
  try {
    if (!body || typeof body !== 'object' || body.noProject === true) return [];
    if (typeof body.workspaceId === 'string' && body.workspaceId.trim()) {
      const id = body.workspaceId.trim();
      const ws = WORKSPACE_KEY_RE.test(id) ? await readWorkspace(id) : null;
      if (!ws || !Array.isArray(ws.projectPaths)) return [];
      const keys = Array.isArray(ws.projectKeys) ? ws.projectKeys : [];
      // Every member's git facts at once, without blocking the event loop: the gate's isGitRepo then answers from its memo.
      await primeGitRepoFacts(ws.projectPaths);
      return ws.projectPaths.map((p, i) => target(p, keys[i], { member: true }));
    }
    const dir = normalizeProjectPath(body.projectDir);
    if (dir && isDir(dir)) await primeGitRepoFacts([dir]);
    return dir && isDir(dir) ? [target(dir)] : [];
  } catch { return []; }
}
