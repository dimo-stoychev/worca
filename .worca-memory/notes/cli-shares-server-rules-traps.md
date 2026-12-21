---
name: cli-shares-server-rules-traps
description: Read before moving a server rule into src/core so `worca` (the CLI, its own process) applies it too: project add/remove/resume, readiness, the runs Map, and "do
paths: src/core/project-added.mjs, src/core/project-remove.mjs, src/core/run-resume.mjs, src/cli/worca-cc.mjs, src/cli/control.mjs, src/core/repo-readiness/cache.mjs, test/wsmap-scan-launch-check.test.mjs
updated: 2026-12-21T00:38:32.044Z
author: Denislav Prinov
---

Checked 2026-12-21 on the P1 cleanup run (shared CLI/server project rules).

**The readiness cache lives in process memory only** (`src/core/repo-readiness/cache.mjs` `entries` Map; nothing in
`repo-readiness/` writes a file or the DB). `evaluateAddedProject` run from the CLI (`worca add` through
`projectAddedWork`) fills a cache the CLI throws away on exit and emits `added`/`changed` to no listener: the app's chip
is NOT warmed, and `worca add` waits up to `INTERACTIVE_TIMEOUT_MS` (8 s, one deadline for all of `collectFacts`) for
nothing. Team metrics and team policy discovery do persist (`project_config` prefs), so those are worth running in the CLI.

**The CLI sees only the DB arm of "a run holds this project".** Runs-Map-only states are invisible to another process:
a server run between `POST /api/run`'s 200 and `createPipeline` (no row yet), and a run past `done` still tearing down
(`isFinishingRun`; the row already reads `done`). `DELETE /api/projects` refuses those; `worca remove` does not. Paused,
running, pausing and created rows ARE seen (the CLI's `reconcileStaleRunning({ liveIds: [] })` leaves rows of a live
server pid alone).

**`worca stop` resolves a project dir its own way**: `src/cli/control.mjs` `cliProjectDirFor` matches only
`projectKey(p.path)` (no "stored key wins" arm), while the server's stop uses `projectDirForKey`
(`src/core/run-resume.mjs`). Reuse that plus the cwd fallback when touching stop.

**"Keeps the event loop free" rows:** a `setImmediate` scheduled right after an async call, checked when the call
settles, catches only a FULLY sync revert. A sync `execFileSync` left on the path after the first real `await` (an
`fs.promises.stat`) passes it (probed: both `scanMemberProblems` git probes swapped for `execFileSync`, 5/5 green). Count
ticks of a short `setInterval` while a fake `git` sleeps (`sleep 0.3` wrapper first on PATH), or bound the longest gap
between ticks, to pin "no sync git anywhere on the path".

**CLI wiring of a shared core rule needs its own CLI-child rows.** Core rows (`test/project-remove.test.mjs`) pin the
rule; nothing pinned `worca remove`'s exit 1 on `PROJECT_BUSY`/`DELETE_FOLDER_REQUIRED` or that it passes no
`deleteFolder` (mutants returning 0, or passing `deleteFolder: true`, stayed green in `cli-subcommands`). A paused row is
seeded in the child's home with a plain INSERT into `pipelines` (`id, project_key, target, status, title, started_at,
updated_at`); an "owned" Folder project is any non-git folder registered directly under `<WORCA_HOME>/.worca-cc/projects`.
