---
name: run-worktree-merge-traps
description: Merging dev in a run worktree, or terminal tests failing with posix_spawnp
updated: 2026-12-19T12:03:08.542Z
author: Bulibas
---

- **posix_spawnp failed** (node-pty, e.g. `test/secrets-canary`, `test/secrets-status-api`) after `npm install` on macOS: `prebuilds/darwin-*/spawn-helper` lacks the execute bit. It reds on a clean `dev` copy too. Fix: `chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper`.
- **`git merge origin/dev` can abort** with "untracked working tree files would be overwritten" under `.claude/skills/<name>`: the run mounted a skill that dev now tracks. Compare with `git show origin/dev:<path>`, move identical copies to the scratch folder, then merge.
