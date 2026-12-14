---
name: server-front-plan-traps
description: Facts a plan that puts a process or test harness in front of ui/server.mjs gets wrong (test helper API, upgrade listener, CI gate rules, boot DB open, shutdown
paths: ui/server.mjs, test/helpers/app-server.mjs, tools/test.mjs, .github/workflows/ci.yml
updated: 2026-12-14T22:47:27.638Z
author: Denislav Prinov
---
Checked on the foundation-and-side-by-side-running refine (2026-12-15, checkpoint `f630784a8`). Each cost a blocking finding.

- **`test/helpers/app-server.mjs` is an 11-line wrapper, not a server launcher.** `appServer(app)` returns
  `http.createServer(app)` with `keepAliveTimeout = 0`; each of its 127 callers imports `ui/server.mjs` itself, calls
  `srv.listen(0)` and builds its URL from `srv.address()`. About 190 more test files import `ui/server.mjs` and build
  their own `http.createServer`. Only 6 test files spawn `node ui/server.mjs` (`api-cross-port-origin`,
  `api-local-peer-guard`, `api-remote-access-failclosed`, `plugin-shim`, `secrets-start-prime`, `server-restart-pauses`)
  plus `cli-ui.test.mjs:231`; `git grep -l ui/server.mjs -- test | xargs grep -l spawn` over-counts (git spawns). A
  re-targeting design must keep `appServer(app)`'s signature and wrap `listen`/`address`/`close`.
- **A second `upgrade` listener cannot take a new path.** `server.on('upgrade')` at `ui/server.mjs:1056-1065` ends any
  socket whose path is not `/ws` or `/preview/` with 400 (`:1064`), and listeners cannot stop each other. A module that
  adds an upgrade path must take `server.listeners('upgrade')`, remove them and re-register one wrapper, after they exist
  (the listen callback at `:10602`, not beside `createServer` at `:937`).
- **`uiControl` and `shutdown` are `ui/server.mjs` locals** (`:7785`, `:10581`; `uiControl.onShutdown = shutdown`
  at `:10612`); a `src/core` module reaches them only through a passed-in callback. `exitCodeFor` (`:10580`) gives
  130/143 for SIGINT/SIGTERM, 75 for `update`, 0 for any other reason, including `POST /api/shutdown`'s `request`.
- **Nothing on the listen path calls `getDb()` before `server.listen`** (`bootMaintenance()` at `:10540` runs
  un-awaited). A second process that must see the migrated schema cannot rely on "the server has booted".
- **`test/tools-test-runner.test.mjs` `gateProblems` (`:612-651`, row at `:691`) needs three things of every ci.yml
  job**: `needs: changes`, an `if` with `!cancelled()` and `needs.changes.outputs.code != 'false'`, and its id in
  `ci-gate.needs` in file order. The `changes` job outputs are `engine` and `code` only and it runs on PRs only. The
  `slow` tier entries in `test/tiers.json` must be mirrored entry for entry in ci.yml's filter (`:458-477`).
- `tools/test.mjs` known flags also include `--timings-out`, `--failures-out`, `--measure-tails`,
  `--test-name-pattern` (`:126-131`); `--shard` is `i/n`; the child env spreads `process.env` and deletes a fixed list
  (`:321-330`). `tools/parity/launch.mjs` targets are `tree|package|docker` only and `parity.mjs run` ignores unknown
  flags. `tools/check-pack.mjs` reads `npm pack --dry-run --json` on stdin; the release runs it with
  `--ignore-scripts`, so `prepack` builds never run before it.
