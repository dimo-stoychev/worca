---
name: run-worktree-merge-traps
description: Traps when merging dev into a branch inside a worca run worktree (node-pty spawn-helper, mounted skills dev tracks)
updated: 2026-12-21T09:29:08.152Z
author: Bulibas
---

- **posix_spawnp failed** (node-pty, e.g. `test/secrets-canary`, `test/secrets-status-api`) after `npm install` on macOS: `prebuilds/darwin-*/spawn-helper` lacks the execute bit. It reds on a clean `dev` copy too. Fix: `chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper`.
- **`git merge origin/dev` can abort** with "untracked working tree files would be overwritten" under `.claude/skills/<name>`: the run mounted a skill that dev now tracks. Compare with `git show origin/dev:<path>`, move identical copies to the scratch folder, then merge.
- **A conflict-fix merge can silently DELETE a skill dev tracks** (PR #2019, 2026-12-20). The run mounts the skill as untracked files, and the merge's teardown recorded `.claude/skills/worca-release-plan/*` as deleted (`a673c3487`). A later merge of dev carries the deletion forward, because dev did not change those files after the base, so no conflict shows it. Check after every such merge: `git diff --name-only <MERGE_HEAD> $(git write-tree) -- .claude` must be empty, and `git diff --name-only origin/dev...HEAD -- .claude` must list only the branch's own edits. To restore, run `git checkout <MERGE_HEAD> -- .claude/skills/<name>`.
- **A linked real-checkout `node_modules` can lack new deps** (`fflate`, `morphdom`, `docx-preview`): 3,220 `ERR_MODULE_NOT_FOUND` reds. `--related --base origin/dev` runs the FULL suite whenever `package.json` is in the branch diff, and it can pass the 1 h background limit. Install for real, and run a seam set of the both-touched files' tests instead.
