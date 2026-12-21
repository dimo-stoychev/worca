---
name: origin-dev-moves-mid-run
description: Rebase or "onto latest dev" runs: origin/dev can move while the run works, so re-check it right before the final commit.
updated: 2026-12-21T13:24:33.503Z
author: Bulibas
---

**`refs/remotes/origin/dev` moves during a run** (2026-12-21, rebase of the Try it feature). Step 0 saw `130b7e788`
(`git ls-remote` agreed). About an hour later, after the cherry-pick was committed, `git merge-base --is-ancestor
origin/dev HEAD` failed: a background `fetch --prune --no-tags origin` (see `git reflog show origin/dev`) had
fast-forwarded it to `1479829d1`. The plan's pinned numbers (dev's `ui/server.mjs` line count + 2 in a structure test)
were stale on the new tip, and only the ancestry check caught it.

- Re-run `git ls-remote origin refs/heads/dev` and `git merge-base --is-ancestor origin/dev HEAD` as the LAST check,
  after the commit, not only at preflight.
- If it moved: `git merge-tree --write-tree --name-only --merge-base=<old> origin/dev HEAD`, then `git rebase
  origin/dev`, then recompute every pin that names dev's numbers, re-run the proof list, and `git commit --amend
  --no-edit`. `git range-diff <old>..<oldcommit> origin/dev..HEAD` proves the patch is otherwise unchanged.
- A saved replay md5 (`git diff <old-base>`) no longer applies on the new base; use the range-diff instead.
- The reviewer re-runs `git ls-remote` + `--is-ancestor` as ITS last command too. On 2026-12-21 the implementer's
  check passed on `878a4e8fa`, then dev took `a8592ebb3` (#2028, new chat read tools) during the ~2 h review. That
  conflicted in `src/core/ask/prompt.mjs` (rule 1's tool list) and in `test/run-event-tools.test.mjs` (tool counts),
  so it was a blocking major. A feature that adds a chat tool collides with ANY dev commit that adds one.
