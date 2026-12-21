---
name: rebase-run-must-commit
description: Read when a plan resets a run branch onto origin/dev and wants to leave the result staged for teardown.
updated: 2026-12-21T12:11:50.308Z
author: Bulibas
---

**A rebase run that leaves its result staged loses dev's tracked mounted skill.** When the run mounts a skill
(`run.json` `injectedPaths`, e.g. `.claude/skills/worca-release-plan`) that `origin/dev` now tracks, teardown's
`_commitWork` (`src/core/run-harness.mjs`) on ANY change first runs `git rm -r --cached` on every excluded path, then
`git add -A` with the excludes, and commits with worca's own message. The result: a commit that also deletes dev's
skill files. It returns early only on a clean `git status --porcelain`.

- So a plan that resets onto dev must have the implementer commit itself (overriding "Do not commit", noted in
  DEVIATIONS) and end every pass with a clean tree; fix cycles amend. The 2026-12-20 rebase run did this and its
  review accepted it. A v2 plan on 2026-12-21 made "stage it for teardown" the fallback, and the implementer role made
  that fallback the real path (refine cycle 1, critical).
- After the commit check `git status --short` is empty and `git diff --name-only origin/dev HEAD -- .claude` prints
  nothing.
