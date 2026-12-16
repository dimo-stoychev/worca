// src/core/store.mjs
// Durable project identity + external history store paths.
// key = <repo-basename-slug>-<sha1(canonicalRoot)[:8]>. Canonical root is the
// parent of the shared .git (via `git rev-parse --git-common-dir`), so every
// worktree of a repo maps to the SAME key. All resolution is sync + fail-safe:
// a non-repo / missing git degrades to the realpath of the dir, never throwing.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname, basename, isAbsolute } from 'node:path';
import { worcaHome } from './projects.mjs';
import { gitAvailable } from './git-available.mjs';
import { NO_PROJECT_KEY, isNoProjectKey, WORK_DIR_NAME } from '../shared/no-project.mjs';

export { NO_PROJECT_KEY, isNoProjectKey } from '../shared/no-project.mjs';

const _keyCache = new Map();

const _rootCache = new Map(); // resolve(projectDir) -> { root, marker, common }

/** Test seam: forget every cached canonicalProjectRoot() answer. */
export function _resetCanonicalRootCache() { _rootCache.clear(); }

// The nearest .git at or above dir (the one git discovers first), as a string that changes when
// that .git is created, removed or replaced (its inode; a worktree's .git FILE also by mtime).
// A folder that is itself a git directory (a bare repository, or a folder inside a .git) counts
// too: git discovers it there. '' = git would find no repository from dir (no process needed to
// tell), unless the env names one (GIT_DIR / GIT_WORK_TREE: see noRepoFrom).
export function gitMarker(dir) {
  const lexical = markerWalk(dir);
  if (lexical) return lexical;
  // git walks up from the PHYSICAL cwd: a folder reached through a symlink (links/app -> repo/packages/app) is in the
  // repository above the link's target, which the walk over the spelled path never meets.
  let real;
  try { real = realpathSync.native(dir); } catch { return ''; }
  return real === dir ? '' : markerWalk(real);
}
function markerWalk(dir) {
  for (let p = dir; ;) {
    try {
      const st = statSync(join(p, '.git'));
      if (st.isFile()) return JSON.stringify([p, st.ino, st.mtimeMs]);
      // git skips a .git dir it cannot use (no HEAD), so the marker does too: else a later
      // `git init` in that very dir (same inode) would leave the cached parent answer standing.
      if (existsSync(join(p, '.git', 'HEAD'))) return JSON.stringify([p, st.ino, 'dir']);
    } catch { /* not here: one level up */ }
    if (looksLikeGitDir(p)) { try { return JSON.stringify([p, statSync(p).ino, 'gitdir']); } catch { /* gone */ } }
    const up = dirname(p);
    if (up === p) return '';
    p = up;
  }
}

/** For a marker that names a `.git` FILE (a linked worktree, a submodule): the git directory it points to, and that
 *  one's common dir, still exist. A marker that names a .git dir or a git directory: true. Spawns nothing. A cached
 *  yes is checked with this on each hit: the .git file does not change when the repository it points to goes. */
export function gitMarkerTargetOk(marker) {
  let m;
  try { m = JSON.parse(marker); } catch { return false; }
  if (!Array.isArray(m) || typeof m[2] !== 'number') return true;
  try {
    const dotGit = join(m[0], '.git');
    const ptr = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, 'utf8'));
    if (!ptr) return false;
    const gitDir = resolve(m[0], ptr[1]);
    if (!existsSync(join(gitDir, 'HEAD'))) return false;
    const cd = join(gitDir, 'commondir');
    return !existsSync(cd) || existsSync(resolve(gitDir, readFileSync(cd, 'utf8').trim()));
  } catch { return false; }
}

// git's own test for a git directory: HEAD, objects/ and refs/ (bare repositories, and the inside of a .git).
function looksLikeGitDir(p) {
  return existsSync(join(p, 'HEAD')) && existsSync(join(p, 'objects')) && existsSync(join(p, 'refs'));
}

/** True when git, started in `dir`, would find no repository: no .git marker at or above it, no git
 *  directory around it, and no GIT_DIR / GIT_WORK_TREE in the env picking one. Spawns nothing. */
export function noRepoFrom(dir, marker = gitMarker(resolve(dir)), env = process.env) {
  return marker === '' && !env.GIT_DIR && !env.GIT_WORK_TREE;
}

// The common dir the memo re-checks on each hit. git prints a relative --git-common-dir against the PHYSICAL cwd, so
// for a folder reached through a symlink `commonAbs` (resolved against the spelled path, which the root answer keeps
// as before) can name nothing; the check then uses the real folder, or the memo would miss on every call.
function commonOnDisk(dir, common, commonAbs) {
  if (isAbsolute(common) || existsSync(commonAbs)) return commonAbs;
  try { return resolve(realpathSync.native(dir), common); } catch { return commonAbs; }
}

/** Absolute path to the canonical main-repo root for `projectDir`. Memoized while the nearest
 *  .git marker is unchanged (workspaces.mjs assertUniqueSet resolves every member of every
 *  workspace on each write); the non-git fallback is never cached — a dir can become a repo —
 *  but with no marker at all it is answered without a git spawn. */
export function canonicalProjectRoot(projectDir) {
  const dir = resolve(projectDir);
  const marker = gitMarker(dir);
  const hit = _rootCache.get(dir);
  if (hit && marker && hit.marker === marker && existsSync(hit.common)) return hit.root;
  // No repository above dir: git rev-parse could only fail, so answer its fallback without starting it
  // (on Windows a git call costs ~100 ms and blocks the event loop while the process is created).
  if (!gitAvailable() || noRepoFrom(dir, marker)) { _rootCache.delete(dir); try { return realpathSync(dir); } catch { return dir; } }
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    if (common) {
      const commonAbs = isAbsolute(common) ? common : resolve(dir, common);
      const root = dirname(commonAbs); // parent of the .git dir
      let out;
      try { out = realpathSync(root); } catch { out = resolve(root); }
      if (marker) _rootCache.set(dir, { root: out, marker, common: commonOnDisk(dir, common, commonAbs) });
      else _rootCache.delete(dir);
      return out;
    }
  } catch {
    /* not a git repo, or git unavailable — fall through */
  }
  _rootCache.delete(dir);
  try { return realpathSync(dir); } catch { return dir; }
}

/**
 * The async way into canonicalProjectRoot's memo (and isGitRepo's, through workspaces.mjs primeGitRepoFacts): one
 * `git rev-parse --is-inside-work-tree --git-common-dir` in `projectDir`, started without blocking the event loop,
 * that leaves the root memoized as canonicalProjectRoot would. Read-only GET routes call it before the sync code
 * that asks, so that code answers from the memo. Resolves { marker, ok } (ok: git found a repository there), or
 * null when git gave no answer (not asked: no repository above, git missing; or it timed out or could not start).
 * Never rejects.
 */
export function primeGitFacts(projectDir) {
  // One git call per folder at a time: requests that arrive together cold (two tabs, onboarding with run defaults)
  // share it.
  const dir = resolve(projectDir);
  const running = _primeInflight.get(dir);
  if (running) return running;
  const p = primeGitFactsNow(dir).finally(() => { if (_primeInflight.get(dir) === p) _primeInflight.delete(dir); });
  _primeInflight.set(dir, p);
  return p;
}
const _primeInflight = new Map();   // resolve(dir) -> the primeGitFactsNow promise running for it
async function primeGitFactsNow(dir) {
  const marker = gitMarker(dir);
  if (noRepoFrom(dir, marker) || !gitAvailable()) return null;
  const out = await new Promise((done) => {
    try {
      execFile('git', ['rev-parse', '--is-inside-work-tree', '--git-common-dir'], { cwd: dir, windowsHide: true, timeout: 10_000 },
        (err, stdout) => done(!err ? String(stdout) : typeof err.code === 'number' && !err.killed && !err.signal ? false : undefined));
    } catch { done(undefined); }
  });
  // Git ran and said no: that is the answer. A timeout or a spawn failure (EAGAIN, EMFILE) is no answer at all:
  // nothing is remembered, and the sync check asks git itself.
  if (out === undefined) return null;
  if (out === false) return { marker, ok: false };
  const common = out.split(/\r?\n/)[1]?.trim();
  if (common && marker && marker === gitMarker(dir)) {   // unchanged while git ran: what canonicalProjectRoot would cache
    const commonAbs = isAbsolute(common) ? common : resolve(dir, common);
    let root;
    try { root = realpathSync(dirname(commonAbs)); } catch { root = resolve(dirname(commonAbs)); }
    _rootCache.set(dir, { root, marker, common: commonOnDisk(dir, common, commonAbs) });
  }
  return { marker, ok: true };
}

/** True when canonicalProjectRoot(projectDir) would answer from its memo or spawn-free (no git call). */
export function canonicalRootKnown(projectDir) {
  const dir = resolve(projectDir);
  const marker = gitMarker(dir);
  if (!gitAvailable() || noRepoFrom(dir, marker)) return true;
  const hit = _rootCache.get(dir);
  return !!(hit && marker && hit.marker === marker && existsSync(hit.common));
}

/** The SHAPE projectKey() produces — `<slug>-<sha1[:8]>`, lowercase. One source of truth for the
 *  readers that validate a key before a lookup or a path join (ui/server.mjs' /api/memory routes),
 *  next to WORKSPACE_KEY_RE's role in workspaces.mjs. */
export const PROJECT_KEY_RE = /^[a-z0-9][a-z0-9-]*-[0-9a-f]{8}$/;

const PIPELINE_ID_RE = /^[0-9a-f]{8}$/;

/** P3: a run without a project works in <worcaHome>/runs/<pipelineId>/work. */
export function noProjectWorkDir(pipelineId) {
  if (!PIPELINE_ID_RE.test(String(pipelineId ?? ''))) throw new Error('noProjectWorkDir: pipeline id must be 8 hex characters');
  return join(worcaHome(), 'runs', String(pipelineId), WORK_DIR_NAME);
}

/** P3: `dir` is exactly <worcaHome>/runs/<8hex>/work (resolved; realpath only as a fallback). Never git. */
export function isNoProjectWorkDir(dir) {
  if (!dir) return false;
  const r = resolve(String(dir));
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);   // NTFS: `WORK`, `ABCD1234` name the same folder
  if (fold(basename(r)) !== WORK_DIR_NAME) return false;
  const id = fold(basename(dirname(r)));
  if (!/^[0-9a-f]{8}$/.test(id)) return false;
  const runs = dirname(dirname(r));
  if (basename(runs).toLowerCase() !== 'runs') return false;       // cheap string checks before worcaHome()
  let home;
  try { home = worcaHome(); } catch { return false; }               // node:test without WORCA_HOME: never a work folder
  const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (same(runs, resolve(home, 'runs'))) return true;
  try { return same(realpathSync(runs), realpathSync(resolve(home, 'runs'))); } catch { return false; }   // macOS /var ↔ /private/var
}

/** Workflow tests 3a (D42, D52): Worca's own copies of projects, one per project key. */
export function testCopiesRoot() {
  return join(worcaHome(), 'workflow-tests', 'repos');
}

/** The folder of Worca's own copy of the project `key`. */
export function testCopyDirFor(key) {
  if (!PROJECT_KEY_RE.test(String(key ?? ''))) throw new Error(`testCopyDirFor: not a project key: ${JSON.stringify(key ?? null)}`);
  return join(testCopiesRoot(), key);
}

/**
 * The real project's key when `dir` is exactly Worca's copy of it (<worcaHome>/workflow-tests/repos/<key>), else null.
 * A path test (realpath only as a fallback), like isNoProjectWorkDir. projectKey() applies it to the canonical root, so
 * every worktree of the copy answers the same key (D52).
 */
export function testCopyKeyOf(dir) {
  if (!dir) return null;
  const r = resolve(String(dir));
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);   // NTFS: one folder, any case
  const name = fold(basename(r));
  if (!PROJECT_KEY_RE.test(name)) return null;
  const parent = dirname(r);
  if (fold(basename(parent)) !== 'repos' || fold(basename(dirname(parent))) !== 'workflow-tests') return null;   // cheap first
  let root;
  try { root = testCopiesRoot(); } catch { return null; }                       // node:test without WORCA_HOME
  if (fold(parent) === fold(resolve(root))) return name;
  // Round 7: the native realpath on Windows, so git's long path and an 8.3 short-name home read as the same folder.
  const real = process.platform === 'win32' ? realpathSync.native : realpathSync;
  try { return fold(real(parent)) === fold(real(root)) ? name : null; } catch { return null; }
}

/** P3: a pipelines row's project dir — its own work folder for the reserved key (lookup never called), else lookup(key).
 *  Workflow tests 3a (D52): a test try with a project ran in Worca's copy of it, so whatever acts on its row (a stop of a
 *  paused try) acts there, never in the person's folder. */
export async function runProjectDir(row, lookup) {
  if (isNoProjectKey(row?.project_key)) return noProjectWorkDir(row.id);
  if (row?.is_test && row?.target !== 'workspace' && PROJECT_KEY_RE.test(String(row?.project_key ?? ''))) return testCopyDirFor(row.project_key);
  return lookup(row?.project_key);
}

/** Stable key for a project. Memoized by resolved input path. */
export function projectKey(projectDir) {
  if (isNoProjectWorkDir(projectDir)) return NO_PROJECT_KEY;   // P3 (S52 guard): never cached, before _keyCache
  const cacheKey = resolve(projectDir);
  const hit = _keyCache.get(cacheKey);
  if (hit) return hit;
  const root = canonicalProjectRoot(projectDir);
  // Workflow tests 3a (D52): Worca's own copy of a project, and every worktree of it, is that project.
  const copyKey = testCopyKeyOf(root);
  if (copyKey) {
    if (gitAvailable()) _keyCache.set(cacheKey, copyKey);
    return copyKey;
  }
  const slug =
    basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
  const hash = createHash('sha1').update(root).digest('hex').slice(0, 8);
  const key = `${slug}-${hash}`;
  if (gitAvailable()) _keyCache.set(cacheKey, key);
  return key;
}

/** Root of the external history store: <worcaHome>/store. */
export function storeRoot() {
  return join(worcaHome(), 'store');
}

/** Per-project store directory: <worcaHome>/store/<key>. */
export function projectStorePath(key) {
  return join(storeRoot(), key);
}

/** Root of the workspace store namespace: <worcaHome>/store/workspaces. */
export function workspacesStoreRoot() {
  return join(storeRoot(), 'workspaces');
}

/** Per-workspace store directory: <worcaHome>/store/workspaces/<workspaceKey>. */
export function workspaceStorePath(workspaceKey) {
  return join(workspacesStoreRoot(), workspaceKey);
}
