---
name: run-worktree-needs-npm-ci
description: Read before running tests, fetching dev or writing under .claude/ in a run worktree: no node_modules, maybe no remote, refused .claude writes.
updated: 2026-12-19T17:04:19.260Z
author: Bulibas
---

**No `node_modules`** in a run worktree (`~/.worca-cc/runs/<id>/repos/<key>`). A test importing a dependency fails whole-file with `ERR_MODULE_NOT_FOUND`, while pure and jsdom tests hide it. A present `node_modules` can be stale (2026-12-06, run b4f3c13c: 3203 fails), so its presence proves nothing. Run `npm install --no-audit --no-fund --no-package-lock` once before the first test. The repo has tracked no `package-lock.json` since `4cf9cf079` (2026-10-22): `npm ci` refuses there, and a plain `npm install` writes an untracked lockfile that teardown's `git add -A` would commit. Never symlink the real checkout's node_modules into a scratch copy (it can lag package.json); install in the scratch copy (~5 s).

**Never name `WORCA_HOST_PID` in a command**: the harness refuses any command line containing it (run 2302da6f stopped after 3 of 7 steps). Do not retry or route it through another shell. Run subsets as `npm test -- <files>`.

**Full suite** (~12,300 tests; 10+ min, about 63 min on the 8-CPU Linux host): use `run_in_background` with `timeout: 3600000`, redirect to a file, and poll for `ℹ fail`. Start it as `env -u ANTHROPIC_BASE_URL -u OPENAI_API_KEY -u FORCE_COLOR GIT_CONFIG_GLOBAL="$HOME/.gitconfig" HOME="$(mktemp -d)" npm test` ([[test-suite-known-failures]]).

**No remote** (possible in a worktree; `git fetch origin dev` then fails): fetch from package.json's `repository`: `git fetch https://github.com/SinishaDjukic/worca-cc.git +refs/heads/dev:refs/remotes/origin/dev`.

**`.claude/` writes are refused in unattended runs** (planner, implementer, readiness): `.claude/rules/*.md` and skills, even tracked ones. Root CLAUDE.md, AGENTS.md, `.cursor/rules/*.mdc` and `.github/copilot-instructions.md` write fine. Never route a refused write through a shell. A plan step that edits `.claude/` cannot finish unattended: say so in the plan, and the implementer puts the stale lines and their replacement in DEVIATIONS.md. Committed project rules live directly under `.claude/rules/` (`.claude/rules/worca/` is self-ignored).

**Full suite "ran past its limit" with no `ℹ` summary** may be ONE hung file, not slowness: output is held in file order, so
everything behind it stays silent (2026-12-19: `test/design-bridge-run.test.mjs` hung alone too, on Node 26, untouched by
the diff). Find the first file of `planShards(files, timings, 1)[0]` with no title in the log, then run the files after it
as an explicit list. A log that starts "waiting for another full test suite" spent its time on the machine-wide lock.
