---
name: run-worktree-merge-traps
description: Read before merging, rebasing or installing in a run worktree; covers node-pty spawn-helper and run-mounted skills blocking git.
updated: 2026-12-20T22:06:24.781Z
author: Bulibas
---

- **posix_spawnp failed** (node-pty, e.g. `test/secrets-canary`, `test/secrets-status-api`) after `npm install` on macOS: `prebuilds/darwin-*/spawn-helper` lacks the execute bit. It reds on a clean `dev` copy too. Fix: `chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper`.
- **`git merge origin/dev` can abort** with "untracked working tree files would be overwritten" under `.claude/skills/<name>`: the run mounted a skill that dev now tracks. Compare with `git show origin/dev:<path>`, move identical copies to the scratch folder, then merge.
- **`git rebase origin/dev` aborts the same way** ("could not detach HEAD"; seen 2026-12-21 with `worca-release-plan`, mounted untracked and tracked on dev). Moving the copy is a `.claude/` write an unattended agent may not make. When every file `cmp`s equal to `git show origin/dev:<path>`, do the rebase as `git reset --hard origin/dev` then `git cherry-pick <sha>` (no `-x`; `GIT_EDITOR=true git cherry-pick --continue` keeps the message and author). The reset silently overwrites the identical untracked copy, so `git status` ends clean and teardown's `_commitWork` commits nothing. Proven on a scratch clone. If any file differs, stop: the reset would destroy it.
