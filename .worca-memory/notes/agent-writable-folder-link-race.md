---
name: agent-writable-folder-link-race
description: Before server code reads, writes or removes a path an agent can swap for a link (memory copies, run cwd), or when testing such a guard
paths: src/core/regular-file.mjs, src/core/real-folder.mjs, src/core/memory-sync.mjs, src/core/memory-store.mjs, src/core/run-manifest.mjs, src/core/fs-atomic.mjs, src/core/workspace-map/graph.mjs, src/core/folder-copy.mjs, src/core/agent-user.mjs, src/core/run-harness.mjs, src/core/run-plan.mjs, src/core/plugin-subagents.mjs, src/core/ask/turn.mjs, docker/entrypoint.sh, test/memory-sync.test.mjs, test/folder-run.test.mjs, test/orchestrator-no-project-resume.test.mjs, test/orchestrator-memory.test.mjs
updated: 2026-12-21T06:51:02.134Z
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
- A chain that starts at the folder you act in follows links above it (the C9 put-back's `realFolderId(rules, rel)` never
  saw a `.claude/rules` link).
- `realDirsBelow` (run-context) answers TRUE for a missing component (ENOENT): a folder flipped between absent and link
  passes about half the time. Pair it with `existsSync`; a missing level is no pass.
- Re-checking every level right before each read, unlink or write only narrows the race (1,728 of 17,867 put-backs lost).
- **A recursive `rm` by path deletes through a folder swapped DURING the removal.** `fs.promises.rm` and `fs.rmSync`
  (Node 22) are JS rimraf: `lstat`, `rmdir` (ENOTEMPTY), `readdir(path)`, `rimraf(path/child)`, each by path. Swap the
  folder for a link between `rmdir` and `readdir` and the server lists and deletes the link target (a hook on `fs.rmdir`
  emptied a victim holding `worca-cc.db`; a racer process won 18 of 4,596 rounds in 10 s).
  - Exposed whenever the parent is group-writable with no sticky bit: `<pipeline.dir>` (2770) and anything a bare `mkdir`
    makes under the hosted umask 0007 (`ask/<thread>/<kind>`).
  - Remove through a handle (below); pin with a hook on `fs.rmdir`/`rmdirSync` that swaps on the first ENOTEMPTY.

**What holds**
- Walk down from a trusted base (pipeline dir, run cwd), one level at a time, never through a link; make a missing level
  with a bare `mkdir`, never `mkdir -p`. Verify the base too: it can be swapped for a link ([[agent-folder-walk-traps]]
  trap 1 has the sticky-bit detail).
- Act through a handle on Linux: open each level `O_DIRECTORY|O_NOFOLLOW` through the one above, act on
  `/proc/self/fd/<fd>/<name>`. Use `inRealFolder(base, dir, fn)` and `copyTreeEntry` (`src/core/real-folder.mjs`), never a
  new walk. Off Linux (no agent
  isolation) the path walk is accepted; say so in the comment.
- Removals: `removeSubagentFolder` (`plugin-subagents.mjs`) opens each folder `O_NOFOLLOW` through its parent, lists via
  `readdirSync('/proc/self/fd/<fd>')`, unlinks or rmdirs through the handles, only unlinks a link, caps depth and
  entries. Pin with an `fs.openSync` hook that swaps the folder right after its open.
- A handle walk that refuses links still deletes what an agent MOVES in (the run's `skills` rm on every start and
  archive's `rm(runDir)` are exposed too): `fstat` the fd BEFORE listing and refuse unless it is the server's uid with no
  group/other write. Full rule, same-parent renames and `MOUNT_SHAPE`: [[agent-folder-walk-traps]] trap 5.
- Prefer writing nothing there: the sync's write-back into the writable copy was dropped (a `stored:<mountHash>:<storeHash>`
  baseline lets the copy keep the run's bytes). A re-read after a listing uses `readRegularText` (lstat + O_NOFOLLOW +
  O_NONBLOCK + `isFile`); a write goes to a `wx` temp file, then a rename.
- A random `wx` temp stops only a link planted BEFORE: the agent can list the folder and swap the temp after it is made,
  so never reopen or read it back by path (`graphWriter` now opens `wx+` and reads through its handle). A read-merge-write
  is the same hole (run.json linked to any JSON file landed merged in the agent-readable run.json).
- `src/core/regular-file.mjs` has the safe calls: `readRegularText`, `readRegularBytes` (`maxBytes`), `copyRegularFile`. Any
  read of a file by a fixed name in a run, pipeline or chat folder uses them, also for text that goes to a model or a page,
  and a sync read (`readRegularTextSync`): a pipe there stops the whole server.
  A copy with `dereference: true` out of an agent folder is the same leak: use `verbatimSymlinks`. A new plain write in
  `src/` or `ui/` must join the register in `test/planted-links.test.mjs` with the reason it is safe.
- **git itself waits on a pipe** at `.git/info/exclude` or `.git/index`: a sync git call in a checkout spreads
  `SYNC_GIT_LIMIT` (`git-available.mjs`), and a copy of git's index uses `copyRegularFile`.
- **A project may link its own `.claude`**, so "refuse every link" breaks real projects and "follow it" deletes through an
  agent's. `mountFolder` (`mount-folder.mjs`) follows a link only while it is the one recorded at mount (`mountLinks`).
- **A search for unsafe writers must also match the Sync forms, `copyFile`, `open(` and `rm(`** (review cycle 3): one for
  `writeFile(` and `mkdir(` missed the exclude append and chat attachments. Run it in node: `git grep` on macOS has no
  `\b` and prints nothing, which reads as "clean". A fixed file name is no safer than a random one: a link planted at
  `live-log.ndjson` sent the log into settings.json. `existsSync` calls a dangling link absent.

**Memory-sync specifics** (`memory-sync.mjs`: `syncBack`, `restoreRulesCopy`)
- Baseline values are read only in memory-sync.mjs, four forms: a plain hash; `rejected:<mount>:<store>`;
  `rejected:<mount>` / `rejected:invalid`; `stored:<mount>:<store>` (the store took the note and the copy keeps the run's
  bytes; a later sync skips it via `syncedHashOf`, deletions read the store hash). A new form must stay out of `isHash`,
  or `storeHashOf` returns the whole string and a deletion never mirrors.
- Keep each outcome of `syncBack` in its own `try`: one `try` around the store write and the old write-back hid a landed
  write (the failed write-back marked the note `rejected` with the OLD store hash and every later sync rewrote it).
  `removeMemory` in the deletion pass had no `try`: one throw repeated on every sync.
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
  - For a new step that writes into or removes from the cwd behind such a guard: check the canary holds that step's
    target folder and a file, delete the guard, run the row. Put the link at `.claude/rules` and at the writable copy's
    root, not only a scope folder. A mock `wf_quick-fix` producer swapping `.claude/rules` in the first implementer
    execution shows the hole in ~3 s.
