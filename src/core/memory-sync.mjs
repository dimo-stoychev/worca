// The per-run memory MOUNT (agent-memory-design.md §4.1, amendment A1) and the
// hash-baselined SYNC-BACK (§5). Pure over injected paths: `root` is the store
// (memory-store.mjs' layout), `mount` is the WRITABLE copy `<pipeline.dir>/memory` (memoryWorkPath); the read-only rules copy is memoryRulesPath(cwd). No DB, no
// orchestrator state, no settings reads — the harness passes caps and paths.
import { mkdir, rm, cp, readFile, writeFile, lstat, stat, rename, unlink, rmdir, readdir, open } from 'node:fs/promises';
import { constants as fsc } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import {
  GLOBAL_SCOPE, projectScope, scopeDir, listMemory, listMemoryDir, hashText,
  parseMemoryFile, writeMemory, removeMemory, snapshotScope, MemoryError, TEAM_MARKER_KEY, rolesOf,
} from './memory-store.mjs';
import { MEMORY_DEFRAG_WORKFLOW_ID } from './graph/builtin-workflows.mjs';
import { isNoProjectKey } from '../shared/no-project.mjs';
import { readRegularText } from './folder-copy.mjs';

/**
 * Two copies of the store per run (memory-write-split design, 2026-09-17):
 *  - the READ-ONLY rules copy INSIDE a run's cwd — Claude Code discovers `<cwd>/.claude/rules/**`
 *    recursively, honours `paths:` frontmatter and hands the files to Task sub-agents (probed on
 *    claude 2.1.270). `.claude` is one of Claude Code's PROTECTED paths: a Write/Edit there is refused
 *    under `-p` whatever the allow rules or hooks say (probed 2.1.273), so nothing is ever written here
 *    by an agent; worca refreshes it from the store after every sync that changed the store.
 *  - the WRITABLE copy = the sync-back mount, `<pipeline.dir>/memory/`, outside every checkout and
 *    cwd (no git hygiene, no tracked guard, survives a pause for the resume sync), passed to every
 *    spawn as `--add-dir` so acceptEdits auto-approves edits there by the documented rule.
 * `worca/` namespaces the rules copy away from a project's own committed rules. Forward slashes on
 * purpose: MEMORY_RULES_REL is also the git pathspec of the §8.8 exclusion set.
 */
export const MEMORY_RULES_REL = '.claude/rules/worca';
/** `<cwd>/.claude/rules/worca` with the platform separator — the read-only copy. */
export function memoryRulesPath(cwd) { return join(cwd, ...MEMORY_RULES_REL.split('/')); }
/** The writable copy's name under the pipeline dir. */
export const MEMORY_WORK_REL = 'memory';
/** `<pipelineDir>/memory` — the writable copy = the sync-back mount. */
export function memoryWorkPath(pipelineDir) { return join(pipelineDir, MEMORY_WORK_REL); }
/**
 * The §8.8 injected-path record of the mount. `kind: 'memory'` is EXCLUDED from every commit,
 * intent-to-add staging and result diff (run-harness `_excludePathspecs`), REMOVED at teardown
 * (`removeInjectedPaths`) and NEVER rescued (`rescueModifiedMounts` handles the skill/claudeMd
 * kinds only — sync-back is this mount's rescue). `source: null`: there is no one source file.
 */
export const MEMORY_INJECTED_ENTRY = Object.freeze({ path: MEMORY_RULES_REL, kind: 'memory', source: null });

export const baselineKey = (rel, name) => `${rel}/${name}.md`;
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const MARKER_LINE_RE = new RegExp(`^${TEAM_MARKER_KEY}: [0-9a-f]{40}\\r?\\n`, 'm');   // a content hash: a user's own `team:` key stays content
/** What a run's sync compares: a note's bytes WITHOUT team memory's tracked-copy line (`team: <hash>` in the frontmatter,
 *  memory-team.mjs). worca writes that line itself — after a push, on a follow — so a marker write in the store is no
 *  change under a live run: the run's later deletion of the note still mirrors (the store copy is the one it synced),
 *  and its later edit lands without a "changed in the store" warning. The writable copy's stale line from mount time is
 *  no change in the mount either. A note without the line hashes as its bytes — exactly as before team memory. */
export function syncHash(text) {
  const s = String(text ?? '');
  const fm = FRONTMATTER_RE.exec(s)?.[0];
  if (!fm || !MARKER_LINE_RE.test(fm)) return hashText(s);
  return hashText(fm.replace(MARKER_LINE_RE, '') + s.slice(fm.length));
}
const byKey = (a, b) => (a.projectKey < b.projectKey ? -1 : a.projectKey > b.projectKey ? 1 : 0);

// ── folders an agent can write, acted on without following a link (C8, C9) ─────
// The writable copy and the rules copy sit in folders an agent can write, while worca acts there as the server's user
// (agent isolation, docker/entrypoint.sh: Linux). A path that is checked and then used can meet a link swapped in
// between, and a check that ends at the last folder misses a link ABOVE it. So every folder is reached from a trusted
// `base` one level at a time, never through a link, and acted on through a Folder:
//  - On Linux `/proc/self/fd/<fd>` names the folder an open handle holds, wherever it is now: a name below it is looked
//    up in THAT folder (like openat), so a link swapped in above it after the check is never followed.
//  - Elsewhere (a local macOS or Windows run: the agent is the server's own OS user and could remove these files
//    itself) the path walk is accepted: every folder from `base` down is lstat'ed again right before each act.
const FD_DIR = process.platform === 'linux' ? '/proc/self/fd' : null;   // as design/paths.mjs inFolder and folder-copy's walk
const O_FOLDER = fsc.O_RDONLY | (fsc.O_DIRECTORY ?? 0) | (fsc.O_NOFOLLOW ?? 0);
const idOf = (st) => `${st.dev}:${st.ino}`;
const notReal = (p) => Object.assign(new Error(`memory: ${p} is not a real folder`), { code: 'ENOTDIR' });

/** The `dev:ino` of `<base>/<parts…>` when every folder below `base` down to it is a real folder (lstat: a link is no
 *  folder), else null (missing, a link, a file). `base` itself is trusted. */
async function chainId(base, parts) {
  let cur = base;
  let st = null;
  try {
    st = await stat(base);
    for (const part of parts) { cur = join(cur, part); st = await lstat(cur); if (!st.isDirectory()) return null; }
  } catch { return null; }
  return st.isDirectory() ? idOf(st) : null;
}

class Folder {
  constructor(base, parts, id, fh) { this.base = base; this.parts = parts; this.id = id; this.fh = fh; this.path = join(base, ...parts); }
  /** What to act on for `name` (a bare name) in this folder; '' is the folder itself. */
  at(name = '') {
    const ref = this.fh ? `${FD_DIR}/${this.fh.fd}` : this.path;
    return name ? (this.fh ? `${ref}/${name}` : join(ref, name)) : ref;
  }
  /** The path a person reads for `p` (an `at()` answer), never a `/proc/self/fd` one. */
  shown(p) {
    const s = String(p);
    const ref = this.at();
    return this.fh && (s === ref || s.startsWith(`${ref}/`)) ? join(this.path, s.slice(ref.length + 1)) : s;
  }
  /** Whether `<base>/<parts…>` is still this folder, every folder down to it real. */
  async same() { return (await chainId(this.base, this.parts)) === this.id; }
  async assertSame() { if (!(await this.same())) throw notReal(this.path); }
  /** The real folder `name` in this one (made where missing, one level, when `create`), or null: missing (no `create`),
   *  a link, a file. Never through a link standing at `name`. */
  async child(name, { create = false } = {}) {
    const parts = [...this.parts, name];
    for (let tries = 0; tries < 2; tries++) {
      if (FD_DIR) {
        let fh;
        try { fh = await open(this.at(name), O_FOLDER); }
        catch (err) { if (err?.code !== 'ENOENT' || !create || tries) return null; }
        if (fh) {
          try { return new Folder(this.base, parts, idOf(await fh.stat()), fh); }
          catch (err) { await fh.close().catch(() => {}); throw err; }
        }
      } else {
        const st = await lstat(this.at(name)).catch((err) => { if (err?.code === 'ENOENT') return null; throw err; });
        if (st) return st.isDirectory() ? new Folder(this.base, parts, idOf(st), null) : null;   // its same() checks the chain
        if (!create || tries) return null;
        await this.assertSame();
      }
      // mkdir never follows a link planted at `name` (EEXIST); the open above then refuses it.
      await mkdir(this.at(name)).catch((err) => { if (err?.code !== 'EEXIST') throw err; });
    }
    return null;
  }
  async close() { if (this.fh) await this.fh.close().catch(() => {}); }
}

/** The real folder `<base>/<parts…>`: every level below `base` a real folder, reached one level at a time (made where
 *  missing when `create`), else null. `base` itself is trusted. Close it when done. */
async function openFolder(base, parts, { create = false } = {}) {
  let cur;
  if (FD_DIR) {
    let fh;
    try { fh = await open(base, fsc.O_RDONLY | (fsc.O_DIRECTORY ?? 0)); } catch { return null; }
    try { cur = new Folder(base, [], idOf(await fh.stat()), fh); } catch { await fh.close().catch(() => {}); return null; }
  } else {
    const st = await stat(base).catch(() => null);
    if (!st?.isDirectory()) return null;
    cur = new Folder(base, [], idOf(st), null);
  }
  for (const part of parts) {
    const next = await cur.child(part, { create }).finally(() => cur.close());
    if (!next) return null;
    cur = next;
  }
  return cur;
}

let tmpSeq = 0;   // two writers in one process must never share a temp name
/** Write `text` at `p` through a fresh temp name beside it (`wx`: never through a link planted at that name), then a
 *  rename, which replaces the entry at `p` itself: a link there is replaced, never followed. */
async function writeReplacing(p, text) {
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}-${++tmpSeq}`;
  try {
    await writeFile(tmp, text, { encoding: 'utf8', flag: 'wx' });
    await rename(tmp, p);
  } catch (err) { await unlink(tmp).catch(() => {}); throw err; }
}

/**
 * Which store scopes a run mounts, and under which mount-relative dir.
 * Single run: global/ + project/ (D6). Workspace run: global/ + projects/<key>/ per
 * member, sorted by projectKey (the orchestrator's member order). `memoryScope`
 * (P2's defrag option) narrows to exactly one dir; 'project' needs a single-project run.
 */
export function mountDirs({ members = [], isWorkspace = false, memoryScope = null } = {}) {
  const out = [{ scope: GLOBAL_SCOPE, rel: 'global', label: 'Global' }];
  if (isWorkspace) {
    for (const m of [...members].sort(byKey)) {
      out.push({ scope: projectScope(m.projectKey), rel: `projects/${m.projectKey}`, label: `Project ${m.projectName || m.projectKey}` });
    }
  } else if (members[0] && !isNoProjectKey(members[0].projectKey)) {
    const m = members[0];
    out.push({ scope: projectScope(m.projectKey), rel: 'project', label: `Project ${m.projectName || m.projectKey}` });
  }
  if (memoryScope === 'global') return out.filter((d) => d.rel === 'global');
  if (memoryScope === 'project') {
    if (isWorkspace) throw new Error('memoryScope "project" needs a single-project run');
    return out.filter((d) => d.rel === 'project');
  }
  return out;
}

export const MEMORY_SCOPES = Object.freeze(['global', 'project']);

/**
 * The run-option gate (agent-memory-design.md §7.3), shared by POST /api/run, the CLI, Ask's
 * proposal validator and the harness constructor: null when the combination is legal, else the
 * reason — an HTTP 400 / CLI usage error / proposal error, verbatim. `memoryScope` is only ever
 * legal with the Memory defragment workflow, that workflow always needs it, and a defragment
 * run is a single-project run (the mount is one scope dir: mountDirs).
 */
export function validateMemoryScope({ workflowId, memoryScope, isWorkspace = false } = {}) {
  const has = memoryScope !== undefined && memoryScope !== null && memoryScope !== '';
  const defrag = workflowId === MEMORY_DEFRAG_WORKFLOW_ID;
  if (has && !MEMORY_SCOPES.includes(memoryScope)) return 'memoryScope must be "global" or "project"';
  if (has && !defrag) return `memoryScope is only valid with the Memory defragment workflow (${MEMORY_DEFRAG_WORKFLOW_ID})`;
  if (defrag && !has) return 'the Memory defragment workflow needs memoryScope ("global" or "project")';
  if (has && isWorkspace) return 'a memory defragment run targets one project, not a workspace';
  return null;
}

/**
 * (Re)create the mount from the store — the rm is scoped to the `worca/` subtree, so a project's
 * own `.claude/rules/*.md` beside it is never touched: every dir exists even when empty (the
 * pointer block tells the agent it is writable), stale content from a previous segment
 * is removed first (the caller syncs back BEFORE remounting on resume), files are
 * COPIED (never linked). Returns the baseline `{ '<rel>/<name>.md': sha1 }`.
 * `gitIgnore: true` writes `<mount>/.gitignore` = `*` FIRST (before any file is copied, so a
 * mount that fails half way never leaves files without their ignore — an ignore without files
 * is harmless, bare files inside a checkout are not): the mount then sits inside a checkout
 * invisibly — an agent's own `git add -A`, a staging pre-commit hook and the reviewer's
 * `git status` all skip it. Not a memory file: `listMemoryDir` lists `*.md` only, so sync-back
 * neither syncs it nor reads it as a deletion. The §8.8 `:(exclude)` pathspec stays as defence
 * in depth (a hand-deleted sentinel, an older git).
 * A dir with `only` (a Set of note names) copies just those notes: a project whose team memory loads team notes only
 * (memory-team.mjs memoryLoadPlan). The baseline then holds only them, so sync-back never reads a note left out as deleted.
 */
export async function mountMemory({ root, mount, dirs, onError, gitIgnore = false, ownSource = null }) {
  // (Windows: an indexer/AV may hold a handle for a moment.)
  await rm(mount, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  await mkdir(mount, { recursive: true });
  if (gitIgnore) await writeFile(join(mount, '.gitignore'), '*\n', 'utf8');
  const baseline = {};
  let files = 0;
  for (const d of dirs) {
    const dest = join(mount, d.rel);
    await mkdir(dest, { recursive: true });
    for (const e of await listMemory(root, d.scope, { onError, hashOf: syncHash, forAgents: true, ownSource })) {   // never another run's held files
      if (d.only && !d.only.has(e.name)) continue;
      await cp(join(scopeDir(root, d.scope), `${e.name}.md`), join(dest, `${e.name}.md`));
      baseline[baselineKey(d.rel, e.name)] = e.hash;
      files++;
    }
  }
  return { mount, dirs, baseline, files };
}

/**
 * The NON-destructive twin of mountMemory, for a mount a process may be READING while we refresh
 * it (the Ask chat's --add-dir base, memory-deps.mjs refreshAskMemoryMount): every store file is
 * written atomically by name (temp + rename), files no longer in the store are unlinked, dirs are
 * created and never removed. No `.gitignore` sentinel — an Ask mount is not inside a checkout.
 * No baseline — nothing syncs back from an Ask mount.
 * Failure is PER FILE: a target that cannot be written keeps its previous copy (a stale rule still
 * loads; a file that never landed is simply absent this turn), its temp is unlinked and its name is
 * reported. Returns `{ files, failed }` where `files` is what the mount SHOULD hold (the store
 * entries of the scope set) and `failed` the names that could not be refreshed this call.
 * `only` on a dir: as in mountMemory — the other notes are not written, and a copy of one already there is unlinked.
 * `dirMode` / `fileMode`: the modes new folders and files are made with (the Ask mount: never group-writable).
 */
export async function refreshMount({ root, mount, dirs, onError, dirMode, fileMode, role = null, ownSource = null }) {
  let files = 0;
  const failed = [];
  for (const d of dirs) {
    const dest = join(mount, d.rel);
    await mkdir(dest, { recursive: true, mode: dirMode });
    // `role` (#943): a note with `roles` that do not name it stays out (the Chat mounts with role 'ask').
    const entries = (await listMemory(root, d.scope, { onError, forAgents: true, ownSource })).filter((e) => (!d.only || d.only.has(e.name)) && (!role || !e.roles.length || e.roles.includes(role)));   // a held file is swept like a gone one
    // `keep` is built from what we actually WROTE or deliberately kept — an entry that vanished
    // between the listing and the read is not in it, so its stale mount copy is swept THIS call.
    const keep = new Set();
    for (const e of entries) {
      const text = await readFile(join(scopeDir(root, d.scope), `${e.name}.md`), 'utf8').catch(() => null);
      if (text === null) continue;                                    // vanished between the listing and the read
      files++;
      const target = join(dest, `${e.name}.md`);
      keep.add(`${e.name}.md`);                                       // written below, or kept as the previous copy on failure
      const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
      try {
        await writeFile(tmp, text, { encoding: 'utf8', mode: fileMode });
        await rename(tmp, target);
      } catch (err) {
        await unlink(tmp).catch(() => {});
        failed.push(e.name);
        onError?.(target, err);
      }
    }
    // Stale files go. A name of THIS shape (`x.md.tmp-<pid>-<ms>`) is another writer's in-flight rename,
    // never a memory file (those end in `.md`) — a memory file named `a.tmp-b` lands as `a.tmp-b.md` and is swept.
    for (const f of await readdir(dest).catch(() => [])) {
      if (keep.has(f) || /\.md\.tmp-\d+-\d+$/.test(f)) continue;
      await unlink(join(dest, f)).catch(() => {});
    }
  }
  return { files, failed };
}

// ── one writer per store root per process ────────────────────────────────────
// A run's parallel executions (scheduler maxParallel, composite slices) and several
// live runs hosted by one server process all sync into the same store. A promise
// chain per root is enough for a single-user tool (no lock file); it keeps two
// syncs from diffing against the same baseline and writing the same file twice.
const storeQueues = new Map();   // root -> settled tail
export function withStoreLock(root, fn) {
  const tail = storeQueues.get(root) || Promise.resolve();
  const run = tail.then(fn);
  const settled = run.catch(() => {});
  storeQueues.set(root, settled);
  settled.then(() => { if (storeQueues.get(root) === settled) storeQueues.delete(root); });
  return run;
}

const REJECTED_INVALID = 'rejected:invalid';
/** `stored:<mountHash>:<storeHash>`: the store took the note and repaired it (frontmatter, name, stamps), while the
 *  writable copy keeps the run's bytes (a sync never writes into it). A later sync skips the note while the copy holds
 *  those bytes. */
const STORED = 'stored:';
const isHash = (v) => typeof v === 'string' && !v.startsWith('rejected:') && !v.startsWith(STORED);
/** The store hash a baseline value still vouches for: a plain hash, or the third segment of a
 *  `rejected:<mountHash>:<storeHash>` marker (the store held the file when its overwrite was
 *  refused, and that copy is what a later deletion may mirror — spec §5 step 5) or of a `stored:` one. null for
 *  `rejected:invalid` and for P1's two-part `rejected:<mountHash>` (the store never vouched). */
const storeHashOf = (v) => (isHash(v) ? v : ((typeof v === 'string' && v.split(':')[2]) || null));
/** The writable copy's hash a baseline value says is synced: a plain hash, or a `stored:` marker's second segment. */
const syncedHashOf = (v) => (isHash(v) ? v : (typeof v === 'string' && v.startsWith(STORED) ? v.split(':')[1] : null));

/** Totals over a list of Change entries — one shape for results.json, the History detail and Ask's
 *  get_run. `failed` = writes the agent attempted that never reached the mount (a refused tool call);
 *  a record written before the write split has no `failed` array and counts as 0. */
export function memoryTotals(changes) {
  const totals = { added: 0, modified: 0, deleted: 0, rejected: 0, failed: 0, proposed: 0 };   // proposed: #943, notes waiting for approval (a sandbox run's, an older local run's); a local run's notes reach the store
  for (const c of Array.isArray(changes) ? changes : []) for (const k of Object.keys(totals)) totals[k] += Array.isArray(c[k]) ? c[k].length : 0;
  return totals;
}

/**
 * Sync the mount back into the store (§5 steps 1–6), serialised per store root. Per mount dir:
 *  - new/changed file: name-repair warning, scope-full / hard-cap / case-twin checks, ONE
 *    snapshot per scope per sync (taken lazily before the first accepted write), store write
 *    via writeMemory. The mount keeps the run's bytes: nothing is ever written into it (C8: a folder an agent can
 *    write), and the baseline remembers `stored:<mountHash>:<storeHash>` when the store repaired them. Added vs modified
 *    is decided by the STORE, never by the baseline.
 *  - store changed since baseline AND mount changed: the run wins (the store's version is
 *    in the snapshot) — warned by name.
 *  - deleted in the mount: removed from the store only when the store still matches the
 *    baseline; otherwise kept + warned. A key whose last write was rejected is dropped with
 *    a warning (the store never took that text).
 *  - a file the store refuses (invalid name, cap, twin, scope full, or a store-side fs
 *    error) stays in the mount, is baselined as `rejected:<mountHash>[:<storeHash>]` (the store
 *    hash rides along when the store held the file, so a later mount deletion of that file
 *    still mirrors; reported ONCE per text, re-tried whenever the text — or the cap — changes)
 *    and never reaches the store.
 *  - a mount file the run EMPTIED is a DELETION request (amendment B19): the memory tool set
 *    has no unlink, and no legitimate memory file is empty (every writer renders a fence), so
 *    the key is handed to the deletion pass above. A NEW empty file is simply ignored; this
 *    arm runs BEFORE the scope-full pre-check, so a full scope never turns it into a rejection.
 *  - a mount file that cannot be READ is skipped this sync with its baseline untouched, and so is one whose bytes are no
 *    longer the ones listed, one that is no regular file at its own name, and every note of a scope folder that is no
 *    real folder from the mount down or changes between its listing and its notes (C8: never read through a link; the
 *    folder is listed and read through its handle, see Folder).
 *  - a store deletion that fails is warned and its key kept, so the next sync tries again.
 *  - `prepare(scope, name, text)` (optional, async): the text the store takes for a file it writes — team memory keeps
 *    its tracked-copy marker its own there, never the writable copy's line from mount time (memory-team.mjs
 *    teamClientText). The baseline then remembers the stored bytes' hash, as for any repair.
 * Never throws for one file's sake; a listing error is reported through `onError`.
 */
export function syncBack(o) { return withStoreLock(o.root, () => syncBackUnlocked(o)); }

async function syncBackUnlocked({ root, mount, dirs, baseline, source, now, caps, onWarn, onError, prepare = null }) {
  const next = { ...baseline };
  const added = [], modified = [], deleted = [], rejected = [];
  const warn = (t) => { if (typeof onWarn === 'function') onWarn(t); };
  for (const d of dirs) {
    // A scope dir that is GONE is never an agent deleting every file in it (agents
    // delete files, not the mount): a remount that failed after its rm, or a ledger
    // older than the mount. Skip it with its baseline untouched — never mirror deletions. A dir swapped for a LINK, or
    // under one (the writable copy itself, `projects/`), is skipped the same way (C8: every folder from the mount down is
    // reached without following a link), so nothing is imported from where it points.
    const folder = await openFolder(dirname(mount), [basename(mount), ...d.rel.split('/')]).catch(() => null);   // an fs error too
    if (!folder) { warn(`memory: mount dir ${d.rel} is missing; skipped this sync (nothing deleted)`); continue; }
    try { await syncDir(d, folder); } finally { await folder.close(); }
  }
  return { baseline: next, added, modified, deleted, rejected, total: added.length + modified.length + deleted.length };

  async function syncDir(d, folder) {
    // …and it must still be that folder after the listing: a folder swapped meanwhile is never read or mirrored as deleted.
    const junk = [];
    const current = await listMemoryDir(folder.at(), { hashOf: syncHash, onError: (p, err) => { if (err?.code === 'ENAME') junk.push(p); else onError?.(folder.shown(p), err); } });
    if (!(await folder.same())) {
      warn(`memory: mount dir ${d.rel} changed while it was synced; the rest of it waits for the next sync (nothing deleted)`);
      return;
    }
    const seen = new Set();
    for (const p of junk) {
      const name = p.split(/[\\/]/).pop().replace(/\.md$/i, '');
      const key = baselineKey(d.rel, name);
      seen.add(key);                                                        // never reaches the deletion pass
      if (baseline[key] !== REJECTED_INVALID) rejected.push({ scope: d.rel, name, reason: 'invalid name (letters, digits, ".", "_", "-" only; no leading or trailing dot; not a Windows device name)' });
      next[key] = REJECTED_INVALID;
    }
    const store = new Map((await listMemory(root, d.scope, { onError, hashOf: syncHash })).map((e) => [e.name, e.hash]));
    let snapped = false;
    // Marked taken only once it is: a write or a deletion after a failed snapshot tries it again, and never lands without one.
    const snapshotOnce = async () => { if (!snapped) { await snapshotScope(root, d.scope, { source, now }); snapped = true; } };
    for (const e of current) {
      const key = baselineKey(d.rel, e.name);
      seen.add(key);
      if (syncedHashOf(next[key]) === e.hash) continue;                       // unchanged since the last sync
      const inStore = store.has(e.name);
      // The marker keeps the STORE hash (when there is one) so the same text is not re-reported
      // on the next sync (the marker must be stable) and a later mount deletion can still tell
      // whether the store copy is the one this run mounted.
      const storeHash = storeHashOf(baseline[key]);
      const marker = `rejected:${e.hash}${storeHash ? `:${storeHash}` : ''}`;
      const reject = (reason) => { if (baseline[key] !== marker) rejected.push({ scope: d.rel, name: e.name, reason }); next[key] = marker; };
      let text;
      // C8: the regular file at its own name only (O_NOFOLLOW, never a FIFO), read through the folder's handle: a note swapped
      // for a link after the listing is never read through, and a FIFO never blocks the store lock.
      try { text = await readRegularText(folder.at(`${e.name}.md`)); }
      catch (err) {
        if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') continue;     // vanished between the listing and the read
        warn(`memory: cannot read ${key}: ${err?.code || err?.message || err}; skipped this sync`); continue;
      }
      // The bytes must be the ones listed and hashed (the listing read them through the folder checked above): a note
      // rewritten or swapped in between waits for the next sync.
      if (syncHash(text) !== e.hash) { warn(`memory: ${key} changed while it was synced; skipped this sync`); continue; }
      // B19: a mount file the agent EMPTIED is a deletion request — the memory tool set has
      // no unlink (Write/Edit only), and no legitimate memory file is empty (every writer
      // renders a fence). Hand the key to the deletion pass: it mirrors the removal only
      // when the store copy is unchanged since the mount (spec §5 step 5), else keeps + warns.
      // A NEW empty file is simply ignored (the deletion pass sees no baseline for it).
      if (!text.trim()) { seen.delete(key); continue; }
      // The scope-full pre-check comes AFTER the read and the B19 arm: a file the run EMPTIED is a
      // deletion request, never a new file, so a full scope must not turn it into a rejection.
      if (!inStore && store.size >= (caps?.maxFilesPerScope ?? Infinity)) { reject(`scope is full (${caps.maxFilesPerScope} files)`); continue; }
      const declared = parseMemoryFile(text).meta.name;
      if (declared && declared !== e.name) warn(`memory: ${key} declares name "${declared}"; repaired to the filename stem "${e.name}"`);
      // C7: the store holds the name but the baseline vouches for no store hash — the run never mounted it (a Chat write
      // or another run added it meanwhile, team-only loading hid it). The run still wins, warned, so two runs that add
      // one name never replace each other's note unseen.
      if (inStore && !storeHash) {
        warn(`memory: ${key} is already in the store and was not mounted by this run; the run's version wins (the store's version is kept in .history)`);
      } else if (inStore && store.get(e.name) !== storeHash) {
        warn(`memory: ${key} changed in the store since this run mounted it; the run's version wins (the store's version is kept in .history)`);
      }
      let repaired;
      try {
        // The bytes the store holds now (writeMemory's own repair — it may keep an unchanged over-cap hook): the baseline
        // takes their hash.
        const stored = prepare ? await prepare(d.scope, e.name, text) : text;
        repaired = await writeMemory(root, d.scope, e.name, stored, { source, now, caps, snapshot: snapshotOnce });
      } catch (err) {
        reject(err instanceof MemoryError ? err.message.replace(/^memory: /, '') : `could not write to the store (${err?.code || err?.name || 'error'})`);
        continue;
      }
      const h = syncHash(repaired.text);
      // The writable copy keeps the run's bytes (nothing is written into a folder an agent can write): when the store
      // repaired them, the baseline remembers both hashes, so a later sync neither writes the same text again nor reads
      // the store's copy as changed.
      next[key] = h === e.hash ? h : `${STORED}${e.hash}:${h}`;
      store.set(e.name, h);
      (inStore ? modified : added).push({ scope: d.rel, name: e.name });
    }
    for (const key of Object.keys(baseline)) {
      if (!key.startsWith(`${d.rel}/`) || seen.has(key)) continue;
      const name = key.slice(d.rel.length + 1).replace(/\.md$/, '');
      if (!store.has(name)) { delete next[key]; continue; }                   // already gone from the store (or never accepted)
      const storeHash = storeHashOf(baseline[key]);
      if (storeHash === null) {                                               // the store never vouched for this key (P1 marker / invalid name)
        warn(`memory: ${key} was deleted by the run after a rejected write; the store's version is kept`);
        delete next[key]; continue;
      }
      if (store.get(name) !== storeHash) {
        warn(`memory: ${key} was deleted by the run but changed in the store since this run mounted it; kept`);
        delete next[key]; continue;
      }
      // One note the store cannot remove (its snapshot fails, an fs error) never stops the sync: warned, and its key kept so
      // the next sync tries again.
      try { await removeMemory(root, d.scope, name, { source, now, snapshot: snapshotOnce }); }
      catch (err) {
        warn(`memory: ${key} was deleted by the run, but the store could not remove it (${err?.code || err?.message || err}); kept; the next sync tries again`);
        continue;
      }
      delete next[key];
      deleted.push({ scope: d.rel, name });
    }
  }
}

// ── the frozen set (memory frozen at run start, #943) ────────────────────────
// An ordinary run loads ONE set of notes for its whole life: at its first mount the store's notes (and the team notes)
// are copied once into `<pipeline.dir>/memory-loaded` (the FROZEN set); the rules copy and the role notes are derived
// from it for every step, and so is the writable copy at the mount (a sandbox run's after every execution and on every
// resume too). A local run's own notes reach the store at once and stay in its writable copy, but never a later step's
// rules copy (restoreRulesCopy puts that copy back); nothing else written mid-run (a sandbox run's proposal, a Chat
// remember, a teammate's push) reaches a later step of the same run.
export const MEMORY_LOADED_REL = 'memory-loaded';
/** `<pipelineDir>/memory-loaded` — the frozen set. */
export function memoryLoadedPath(pipelineDir) { return join(pipelineDir, MEMORY_LOADED_REL); }
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Every note of a frozen set: `[{ path, rel, name, text, sha256, bytes, roles, alwaysOn }]` sorted by path. `path` is
 * relative to the set (`project/foo.md`, `team/bar.md`, `projects/<key>/x.md`), `rel` its folder. A file that cannot be
 * read is skipped (onError). Never throws for a missing set: [].
 */
export async function readFrozenSet(dir, { onError } = {}) {
  const out = [];
  const walk = async (rel) => {
    let entries;
    try { entries = await readdir(rel ? join(dir, ...rel.split('/')) : dir, { withFileTypes: true }); }
    catch (err) { if (err?.code !== 'ENOENT') onError?.(join(dir, rel), err); return; }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { await walk(child); continue; }
      if (!e.isFile() || !e.name.endsWith('.md') || !rel) continue;
      const text = await readFile(join(dir, ...child.split('/')), 'utf8').catch((err) => { onError?.(join(dir, child), err); return null; });
      if (text === null) continue;
      const { meta } = parseMemoryFile(text);
      const roles = rolesOf(meta);
      out.push({ path: child, rel, name: e.name.slice(0, -3), text, sha256: sha256(text), bytes: Buffer.byteLength(text, 'utf8'),
        roles, alwaysOn: !roles.length && !meta.paths.length });
    }
  };
  await walk('');
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** What a run records about the set it loaded: `set` (sha256 over the sorted `path sha256` lines) and the files. */
export function frozenManifest(entries) {
  const files = (entries || []).map((e) => ({ path: e.path, sha256: e.sha256, bytes: e.bytes, ...(e.roles.length ? { roles: e.roles } : {}) }));
  return { set: sha256(files.map((f) => `${f.path} ${f.sha256}\n`).join('')), files };
}

/**
 * (Re)write the two copies a run's agents see from its frozen set: the WRITABLE copy (`mount`) holds the notes of `dirs`
 * (every local note, role notes included: the writable copy is where an agent edits one); the READ-ONLY rules copy
 * (`rules`, `.gitignore` = `*` first, as mountMemory) holds every note WITHOUT roles, team folders included — Claude Code
 * loads it natively, and a role note reaches only its roles' prompts. Both are removed first. Returns the writable copy's
 * baseline `{ '<rel>/<name>.md': syncHash }`.
 * `mount: null` (a resume that keeps its writable copy) writes the rules copy only, never touches the writable copy, and
 * returns `{}`.
 */
export async function writeFrozenCopies({ entries, mount, rules, dirs }) {
  const rels = new Set((dirs || []).map((d) => d.rel));
  for (const target of [mount, rules].filter(Boolean)) {
    await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    await mkdir(target, { recursive: true });
  }
  if (rules) await writeFile(join(rules, '.gitignore'), '*\n', 'utf8');
  // Every scope dir exists in both copies even when empty, as mountMemory makes them.
  for (const d of dirs || []) for (const target of [mount, rules].filter(Boolean)) await mkdir(join(target, ...d.rel.split('/')), { recursive: true });
  const baseline = {};
  for (const e of entries || []) {
    if (mount && rels.has(e.rel)) {
      await writeFile(join(mount, ...e.path.split('/')), e.text, 'utf8');
      baseline[baselineKey(e.rel, e.name)] = syncHash(e.text);
    }
    if (rules && !e.roles.length) {
      await mkdir(join(rules, ...e.rel.split('/')), { recursive: true });
      await writeFile(join(rules, ...e.path.split('/')), e.text, 'utf8');
    }
  }
  return baseline;
}

/** The `## Worca memory for this role` section: the bodies of the frozen notes whose `roles` name `role`, or ''. Rendered
 *  apart from the pointer block (a blank line ends that block: memoryDirsFromPrompt). */
export function renderRoleNotes(entries, role) {
  const key = String(role || '').toLowerCase();
  const mine = key ? (entries || []).filter((e) => e.roles.includes(key)) : [];
  if (!mine.length) return '';
  const parts = mine.map((e) => `### ${e.path}\n\n${String(parseMemoryFile(e.text).body || '').trim()}`);
  return `## Worca memory for the ${key} role\n\nNotes kept for this role only (they are in the writable copy too, to edit).\n\n${parts.join('\n\n')}\n`;
}

/**
 * Put the READ-ONLY rules copy `memoryRulesPath(cwd)` back to exactly what writeFrozenCopies wrote there (C9): every
 * frozen note WITHOUT roles (team folders included) and the `.gitignore` = `*`. Claude Code refuses a write there, another
 * engine does not, and such a write never reaches the store; without this a later step would load it.
 * File by file, never a folder at once, because a parallel step may be loading the copy: a changed or missing note is
 * written to a temp name in its folder and renamed over (a link or other non-regular entry where a note belongs is
 * replaced, never followed; so is a folder there, which is no loaded note); a file or link that is no expected note is
 * unlinked, also one standing where a folder belongs. No other folder is removed or replaced (a missing note's folder is
 * created). A copy that is gone (an agent's `git clean -fdx`: it is git-ignored) is made again, one folder at a time.
 * The cwd is trusted; `.claude`, `.claude/rules` and every folder below are reached one level at a time, never through a
 * link, and each is acted on through a Folder (its handle on Linux; elsewhere its chain from the cwd is lstat'ed again
 * before anything in it is unlinked or written), so a folder swapped for a link meanwhile is never followed. Nothing
 * outside the copy is touched, and never the store. An untouched copy costs one read per note and writes nothing.
 * Returns what it put back, sorted: `[{ rel, name, kind }]`, `kind` 'changed' | 'missing' | 'added', `rel` the folder
 * below the copy ('' at its root), `name` the file name without `.md`. The `.gitignore` is put back but never listed.
 * Throws (code ENOTDIR) only when a folder from the cwd down to the copy is no real folder (a file, a link). An entry that
 * cannot be put back (its folder swapped for a link, an fs error) is passed to `onError(path, err)` and skipped: the rest
 * is still put back and reported.
 * Calls on one copy run one after the other (one call's temp would be another's added file).
 */
export async function restoreRulesCopy(o) { return withStoreLock(memoryRulesPath(o.cwd), () => restoreRulesCopyUnlocked(o)); }

async function restoreRulesCopyUnlocked({ entries, cwd, onError }) {
  const top = await openFolder(cwd, MEMORY_RULES_REL.split('/'), { create: true });
  if (!top) throw notReal(memoryRulesPath(cwd));
  // What each folder holds: `rel` ('' = the copy's root) -> its notes (name -> text) and its sub-folders.
  const notes = new Map([['', new Map([['.gitignore', '*\n']])]]);
  const subs = new Map();
  const of = (map, rel, make) => map.get(rel) || map.set(rel, make()).get(rel);
  for (const e of entries || []) {
    if (e.roles.length) continue;
    const parts = e.path.split('/');
    const name = parts.pop();
    let rel = '';
    for (const p of parts) { of(subs, rel, () => new Set()).add(p); rel = rel ? `${rel}/${p}` : p; }
    of(notes, rel, () => new Map()).set(name, e.text);
  }
  const out = [];
  const report = (rel, name, kind) => { if (rel || name !== '.gitignore') out.push({ rel, name: name.replace(/\.md$/, ''), kind }); };
  const skip = (folder, name, err) => onError?.(name ? join(folder.path, name) : folder.path, err);
  const absent = (err) => { if (err?.code === 'ENOENT') return null; throw err; };
  // The bytes of the regular file standing at `p` itself (O_NOFOLLOW: a link swapped in after the lstat never opens).
  const regularBytes = async (p) => {
    let fh;
    try { fh = await open(p, fsc.O_RDONLY | (fsc.O_NOFOLLOW ?? 0) | (fsc.O_NONBLOCK ?? 0)); } catch { return null; }
    try { return (await fh.stat()).isFile() ? await fh.readFile() : null; } finally { await fh.close(); }
  };
  // A real folder standing where a note belongs, removed through its own handle: links inside are unlinked, never followed.
  const removeTree = async (folder, name) => {
    const sub = await folder.child(name);
    if (!sub) throw notReal(join(folder.path, name));
    try {
      for (const d of await readdir(sub.at(), { withFileTypes: true })) {
        if (d.isDirectory()) await removeTree(sub, d.name);
        else { await sub.assertSame(); await unlink(sub.at(d.name)); }
      }
    } finally { await sub.close(); }
    await folder.assertSame();
    await rmdir(folder.at(name));
  };
  const check = async (folder, rel, name, text) => {
    const p = folder.at(name);
    const st = await lstat(p).catch(absent);
    if (st?.isFile() && (await regularBytes(p))?.equals(Buffer.from(text, 'utf8'))) return;
    if (st?.isDirectory()) await removeTree(folder, name);
    await folder.assertSame();                                              // never written through a folder swapped for a link
    await writeReplacing(p, text);                                          // replaces the entry itself, never a link's target
    report(rel, name, st ? 'changed' : 'missing');
  };
  const checked = async (folder, rel, name, text) => { try { await check(folder, rel, name, text); } catch (err) { skip(folder, name, err); } };
  const visit = async (folder, rel) => {
    const mine = notes.get(rel) || new Map();
    if (!rel) await checked(folder, rel, '.gitignore', '*\n');              // first, as writeFrozenCopies writes it
    let list;
    try { list = await readdir(folder.at(), { withFileTypes: true }); } catch (err) { skip(folder, '', err); return; }
    const walked = new Set();
    for (const d of list) {
      if (mine.has(d.name)) continue;                                       // a note, or a folder in its place: check() below
      if (d.isDirectory()) { walked.add(d.name); await within(folder, rel, d.name, false); continue; }
      try {
        await folder.assertSame();                                          // never unlink through a folder swapped for a link
        await unlink(folder.at(d.name));
        report(rel, d.name, 'added');
      } catch (err) { skip(folder, d.name, err); }
    }
    for (const [name, text] of mine) if (rel || name !== '.gitignore') await checked(folder, rel, name, text);
    for (const name of subs.get(rel) || []) if (!walked.has(name)) await within(folder, rel, name, true);
  };
  const within = async (folder, rel, name, create) => {
    let sub;
    try { sub = await folder.child(name, { create }); } catch (err) { skip(folder, name, err); return; }
    if (!sub) { skip(folder, name, notReal(join(folder.path, name))); return; }
    try { await visit(sub, rel ? `${rel}/${name}` : name); } finally { await sub.close(); }
  };
  try { await visit(top, ''); } finally { await top.close(); }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => cmp(a.rel, b.rel) || cmp(a.name, b.name));        // one entry per path: (rel, name) is unique
}
