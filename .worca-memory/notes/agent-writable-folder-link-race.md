---
name: agent-writable-folder-link-race
description: Before server code reads, writes or removes a path an agent can swap for a link (memory copies, run cwd), or when testing such a guard
paths: src/core/regular-file.mjs, src/core/real-folder.mjs, src/core/memory-sync.mjs, src/core/memory-store.mjs, src/core/run-manifest.mjs, src/core/fs-atomic.mjs, src/core/workspace-map/graph.mjs, src/core/folder-copy.mjs, src/core/agent-user.mjs, src/core/run-harness.mjs, src/core/run-plan.mjs, src/core/plugin-subagents.mjs, src/core/ask/turn.mjs, docker/entrypoint.sh, test/memory-sync.test.mjs, test/folder-run.test.mjs, test/orchestrator-no-project-resume.test.mjs, test/orchestrator-memory.test.mjs
updated: 2026-12-21T12:13:38.253Z
author: Denislav Prinov
---

Under hosted isolation (docker/entrypoint.sh) the agent is `worca-agent`; the DB, settings and plugin secrets are
private to `worca`, and `WORCA_HOME` is `/worca`. Every component of a path the server touches in the writable copy
`<pipeline.dir>/memory`, the rules copy `<cwd>/.claude/rules/worca` and `memory.json` is agent-controlled:
`ln -s / <cwd>/.claude/rules` turns a walk or unlink of the rules copy into deleting the DB, settings and store.
Depth caps, FIFOs, failed listings and folders an agent moves in: [[agent-folder-walk-traps]].

**Path checks that do NOT hold**
- `lstat(path)` and `stat(dir).isDirectory()` see the LAST component only. With `<pipeline.dir>/memory` -> `/outside`,
  the sync imported `/outside/project/*.md` into the run's own scopes.
- A chain that starts at the folder you act in follows links above it.
- `realDirsBelow` (run-context) answers TRUE for a missing component (ENOENT): a folder flipped between absent and link
  passes about half the time. Pair it with `existsSync`; a missing level is no pass.
- **A recursive `rm` by path deletes through a folder swapped DURING the removal.** `fs.promises.rm` and `fs.rmSync`
  (Node 22) list and delete by path at each level: a link put there between `rmdir` and `readdir` loses the target's files.
  - `git worktree remove --force` deletes by path too. Use `removeFolderTree(base, dir)` or `removeTreeEntry` (`real-folder.mjs`);
    pin with a hook on `rmdir`/`rmdirSync`: a test that hooks `fs.promises.rm` is blind off Windows.

**What holds**
- Walk down from a trusted base, one level at a time, never through a link; make a missing level with a bare `mkdir`, never
  `mkdir -p`. A run cwd is no trusted base (below; sticky-bit detail in [[agent-folder-walk-traps]] trap 1).
- Act through a handle on Linux: open each level `O_DIRECTORY|O_NOFOLLOW` through the one above, act on
  `/proc/self/fd/<fd>/<name>`. Use `inRealFolder(base, dir, fn)` and `copyTreeEntry` (`src/core/real-folder.mjs`), never a
  new walk. Off Linux (no agent isolation) the path walk is accepted.
- A handle walk that refuses links still deletes what an agent MOVES in (the run's `skills` rm on every start and
  archive's `rm(runDir)` are exposed too): `fstat` the fd BEFORE listing and refuse unless it is the server's uid with no
  group/other write. Full rule, same-parent renames and `MOUNT_SHAPE`: [[agent-folder-walk-traps]] trap 5.
- A re-read after a listing uses `readRegularText` (lstat + O_NOFOLLOW +
  O_NONBLOCK + `isFile`); a write goes to a `wx` temp file, then a rename.
- A random `wx` temp stops only a link planted BEFORE: never reopen or read it back by path (open `wx+`, read through the
  handle). A read-merge-write is the same hole: the linked file's text lands in the agent-readable one.
- `src/core/regular-file.mjs` has the safe calls: `readRegularText`, `readRegularBytes` (`maxBytes`), `copyRegularFile`. Any
  read of a file by a fixed name in a run, pipeline or chat folder uses them, also for text that goes to a model or a page,
  and a sync read (`readRegularTextSync`): a pipe there stops the whole server.
  A copy with `dereference: true` out of an agent folder is the same leak: use `verbatimSymlinks`. A new plain write in
  `src/` or `ui/` must join the register in `test/planted-links.test.mjs` with the reason it is safe.
- **The checkout itself can be the link** (`runs/<id>/repos` is renameable): `realpath(cwd)` as the root then trusts the
  victim. Open it with `openCheckout(dir)` (`mount-folder.mjs`, from `runs/` down); a sync caller uses `trustedAbove(cwd)` as
  the base of `inRealFolderSync`. A read judged after its open: `openRegularFile({ follow, root })`;
  `root` is the NATIVE realpath (`realpathSync.native`):
  the plain one keeps the typed spelling, and a home typed another way refuses every read.
- **git itself waits on a pipe** in `.git` (`info/exclude`, `index`, `HEAD`, `config`): a sync call spreads `SYNC_GIT_LIMIT`,
  the guarded env refuses first (`blockedGitFile`). A git ended that way gave NO answer: ask `gitAnswered(err)` before
  reading a failure as "no" (a slow git once gave a project a second key and dropped its own skills).
- **A project may link its own `.claude`**, so "refuse every link" breaks real projects and "follow it" deletes through an
  agent's. `mountFolder` (`mount-folder.mjs`) follows a link only while it is the one recorded at mount (`mountLinks`).
- **A mount's recorded path is no proof the files are Worca's**: an agent that links `.agents/skills` to `.claude/skills` made
  the commit, the rescue and the teardown treat the PROJECT's skills as mounts (critical). Every reader of `injectedPaths`
  asks `_leadsElsewhere`; a git listing of such paths needs `-z` (quoted non-ASCII names).
- **A search for unsafe writers must also match the Sync forms, `copyFile`, `open(` and `rm(`** (review cycle 3): one for
  `writeFile(` and `mkdir(` missed the exclude append and chat attachments. Run it in node: `git grep` on macOS has no
  `\b` and prints nothing, which reads as "clean". A fixed file name is no safer than a random one: a link planted at
  `live-log.ndjson` sent the log into settings.json. `existsSync` calls a dangling link absent.

**Memory-sync specifics** (`memory-sync.mjs`: `syncBack`, `restoreRulesCopy`)
- Baseline values are read only in memory-sync.mjs, four forms: a plain hash; `rejected:<mount>:<store>`;
  `rejected:<mount>` / `rejected:invalid`; `stored:<mount>:<store>` (the store took the note and the copy keeps the run's
  bytes; a later sync skips it via `syncedHashOf`, deletions read the store hash). A new form must stay out of `isHash`,
  or `storeHashOf` returns the whole string and a deletion never mirrors.
- Keep each outcome of `syncBack` in its own `try`: one around two writes hid a landed write, and a throw with none repeats
  on every sync.
- Rig for mid-sync swaps (`withFsHook`, `test/memory-sync.test.mjs`): replace `fs.promises.<name>`, then
  `syncBuiltinESMExports()`. Swap after `readdir` of a folder, after `readFile` of a note, after `rename` onto the store
  path, or inside the hooked call right after a check (`writeFile` of the `*.tmp-*` name); the link target must stay
  untouched. Swap with SYNC calls (`renameSync`, `symlinkSync`, `unlinkSync`) inside the hook (an `fs.promises` call can
  re-enter). On Linux hooks see `/proc/self/fd/...` paths: match with `realpathSync` (`resolvesTo`), never a string compare.
- macOS cannot traverse `/dev/fd/<n>/<name>` (ENOTDIR): the handle branch never runs locally and a Linux-only row returns
  early (`checkRows` has no `skip`). Prove a row bites by deleting the early return in a scratch copy: it must go red
  under the path walk.
- A pipe row must let the reader go (`openSync(fifo, O_RDWR | O_NONBLOCK)` after 3 s) and assert it never waited, or its
  red run hangs. Race probe: a python loop `symlink(victim, p); sleep(0.0005); unlink(p); sleep(0.0005)` beside the write.
- A guard in front of a call that writes into the run cwd (`_folderCopyIntact()`, `realDirsBelow(cwd, MEMORY_RULES_REL)`)
  is pinned only when the swapped-in link TARGET holds the folder that call would write into; otherwise the call fails by
  itself and deleting the guard stays green. A canary holding
  only `secret.txt` let the mutant pass; `plant()` in `test/folder-run.test.mjs` also writes `.claude/rules/worca/mine.md`.
  - Put the link at `.claude/rules` and at the writable copy's root too, not only at a scope folder.
