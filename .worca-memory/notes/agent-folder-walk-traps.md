---
name: agent-folder-walk-traps
description: Before server code lists, walks, mirrors or removes an agent-written folder: depth caps, FIFOs under a lock, failed listings, folders moved in
paths: src/core/memory-sync.mjs, src/core/memory-store.mjs, src/core/folder-copy.mjs, src/core/agent-user.mjs, src/core/run-harness.mjs, src/core/run-plan.mjs, src/core/plugin-subagents.mjs, src/core/ask/turn.mjs, src/core/real-folder.mjs, src/core/worktree.mjs
updated: 2026-12-21T13:55:07.392Z
author: Denislav Prinov
---

All hold for any server-side walk over agent-written folders (memory copies, Folder copies, plugin mounts). Path checks
and handle walks: [[agent-writable-folder-link-race]].

**0. A safe last component is not a safe path** (cleanup 1 of 4, review cycle 2, 2026-12-21, critical). `writeFileAtomic`,
`readRegularText`/`readRegularBytes` and `cp({ verbatimSymlinks })` guard the file's own name only, and
`mkdir(dirname(dest), { recursive: true })` accepts a link silently. `ln -s <home> <pipelineDir>/stray` sent
`scanStrayEntries` and `rescueModifiedMounts` into Worca's home. For any path with a subfolder below the agent's folder,
make each level one at a time (`realFoldersUnder`, folder-apply.mjs) or read through `openArtifactUnder`, and pin a row
that plants the link one level UP.

**1. Checks must cover the starting folder too.** A walk that checks "every folder below `base`" and trusts `base` is
wrong when `base` is a run cwd: hosted, `runs/<id>/repos/<key>` can be renamed and replaced by a link (only `runs/` and
`store/` entries are sticky).
- Record the folder's `dev:ino` at setup; open it `O_DIRECTORY|O_NOFOLLOW` and compare `fstat`. In Folder mode
  `_folderCopyIntact()` followed by an `await` is a check-then-act pair.
- Probe: `restoreRulesCopy({ cwd: <link> })` created `.claude/rules/worca` in the link target and unlinked files there.
- A REGISTERED project folder too: `$data/projects` is `chmod 2770` with no sticky bit (docker/entrypoint.sh), so
  `$data/projects/<name>` can be swapped for a link. A reader taking `realpath(projectDir)` as its root (`readProjectFile`,
  run-plan.mjs) then "contains" any worca-private file, and `fdInside` checks against the same root. Probe: link it to a
  dir holding `credentials.json`; `readRunPlan({ file: 'credentials.json' }, { projectDir })` returned its text.

**2. A `/proc/self/fd/<fd>/<name>` handle walk has no PATH_MAX bound.** The old path walk stopped on ENAMETOOLONG near
depth 2000; the handle walk descends any depth, each level holding an fd plus `parts` and a joined path (memory grows
with depth squared; a 20,000-deep nest, made in under a second, is out of memory). Give every recursive walk over agent
folders a depth cap and an entry budget; pin each with a nest deeper than the cap, counting `open` calls with `withFsHook`.

**3. Every read under a lock must be non-blocking, the listing's included.** `listMemoryDir` (memory-store.mjs) read each
`.md` with a plain `readFile`: a regular file at `readdir` time can be a FIFO with a writer at read time, and inside
`syncBack` that blocks forever holding `withStoreLock(root)`, which every store writer waits on. Pin: swap the FIFO right
after the real `readdir` (hook on `fs.promises.readdir`); assert the sync settles and a queued `withStoreLock` caller runs.

**4. A failed listing must never read as an empty folder.** `readdirMaybe` returns `[]` on any error, and in `syncBack`
`[]` means "every baselined note was deleted": `chmod 000` on a scope folder of the writable copy queued all its notes for
removal. Skip a scope whose listing failed like a missing one. Pin with `chmod 000` on the scope folder itself (an
unreadable PARENT does not cover it).

**5. A walk that refuses links still removes a real folder an agent MOVES into its path** (expert agents, 2026-12-07,
cycle 3, major). The plugin sub-agent removal opened each level O_NOFOLLOW through its parent's handle (sound against
links), but hosted, `store/<key>` and `<pipeline.dir>` are group-writable with no sticky bit and `pipelines` keeps group
write under its sticky bit (`claimForAgent`): a pool agent could `mv store/<keyB>/pipelines <pipeline.dir>/subagents/x`
and the next run start deleted another person's runs.
- Moving a folder to another parent needs write on the folder itself, so check the HANDLE before listing it: `fstat`,
  refuse unless `st.uid === process.geteuid()` and `(st.mode & 0o022) === 0` (`onlyOurs`, plugin-subagents.mjs). Check
  the same right after a `mkdir(0o750)` before adopting it (g+w means swapped in).
- This holds only if every folder the server makes there is fchmod-ed 0750. A plain mkdir under the hosted umask 0007
  makes 2770, which the check refuses; so does `docker/entrypoint.sh`'s once-per-volume `chmod -R g+rwX` over `store/`
  (`.agent-isolation`) and `ask/` (`.agent-pool`): every folder the server left there before isolation was switched on is
  refused forever (cycle 4, major). Re-tighten them in that one-time block as `.design-share` does (`-exec chmod 0700`,
  pinned in `test/docker-files.test.mjs`). In `find -path`, `*` matches `/` too: pin depth with `-mindepth N -maxdepth N`
  and anchor on `"$wh/store/..."`, or `*/pipelines/*/subagents` also closes a deeper `subagents`. Run the lines in `sh`
  over a fixture tree in the test (BSD and GNU find both take them).
- `onlyOurs` does NOT cover a SAME-PARENT rename (rename(2) inside one folder needs write on that folder only). Server
  folders kept 0750/2750 in an agent-writable folder pass it: `<pipeline.dir>/extras` (`claimExtrasDir`) and
  `<pipeline.dir>/skills` (`mkdirShared`): `mv extras subagents`, then any resume: the drop empties it (probed). The older
  `skills` rm by path (`_planSkills`, `_resolveSkills`, skills mount.mjs `rmSync(base)`) has no check at all. A removal
  must check identity (a `dev:ino` recorded at mount) or shape. Shape landed (`MOUNT_SHAPE`): before removing ANY entry,
  `lstat` every listed name against what the writer puts at that level and throw on the first misfit.
  - Accept SUBSETS (a half-written mount, an empty plugin folder) or a failed write is refused on every later attempt;
    accept files the OS leaves as files at EVERY level, the base included (Finder's `.DS_Store`, AppleDouble `._*`: one
    `.DS_Store` made every remount of that run throw `not a mount`).
  - The level regex must match the writer's GENERATED names (`<plugin>-agents-<k>` passes `DIR_NAME_RE`'s 64 chars). An
    entry that was a file at `lstat` and opens as a folder is a misfit too. The shape also bounds depth, so a depth cap goes
    dead. Off Linux the shape check protects nothing (agents run as the server's user).
  - Pin "checked before any goes" by sorting the misfit LAST with a `readdirSync` hook (readdir order differs per disk).
- Rows that run on macOS: `chmod 0770` a folder with contents and `renameSync` it in as the base, inside an agent-made
  base, and inside a mount. Stub `process.geteuid = () => uid + 1` for the owner term; use `process.umask(0o022)` in
  fixtures (a host umask of 002 makes them group-writable).

**6. One check of the root before a loop over an agent-written list is a race** (2026-12-21, critical, probed): `_ownCheckout` once,
then a `realpath(root)` per `injectedPaths` entry; a swap after the first entry deleted the database. Hold ONE handle.

**7. A time limit on a sync git call is not an answer.** `SYNC_GIT_LIMIT` kills git after 10 s; `projectKey` cached the
fallback key, `trackedSkillNames` read "nothing tracked". A non-number `err.status` is "unknown": no cache, no write.

**8. A hand-written removal must take a missing name as done, at every step** (2026-12-21, major). `rm -rf` of a tool that is
ending runs beside it: ENOENT from `readdir`, `open` or the identity check of a sub-folder must skip that name only. A
`catch` for ENOENT around the whole sync walk ended it half way and hid it. Try `rmdir` before listing (an empty folder of
the agent's user cannot be read). Pin: `rm -rf` a sub-tree during each form. Search removals by their constants too
(`rm(dir, RM)`), and never `realpath` a path before the check for links: the real path always looks fine.
