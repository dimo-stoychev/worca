---
name: server-front-plan-traps
description: Facts a plan that puts a process or test harness in front of ui/server.mjs gets wrong (test helper API, upgrade listener, CI gate rules, boot DB open, shutdown
paths: ui/server.mjs, test/helpers/app-server.mjs, tools/test.mjs, .github/workflows/ci.yml
updated: 2026-12-15T05:07:43.988Z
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
- **A second `upgrade` or `request` listener cannot take a new path.** `server.on('upgrade')` at `ui/server.mjs:1056-1065`
  ends any socket whose path is not `/ws` or `/preview/` with 400 (`:1064`), and listeners cannot stop each other; the same
  holds for `request` (Express is the listener `http.createServer(app)` registers, so a prepended listener that ANSWERS a
  path still lets Express write on the same response). A module that adds a path on either event must take
  `server.listeners(event)`, remove them and re-register one wrapper, after they exist (the listen callback at `:10602`,
  not beside `createServer` at `:937`). Cycle 2 of the same refine found the plan had re-made the trap for `request`.
- **A proxy that adds its own secret header to forwarded requests must refuse its internal paths at the edge.** The v2
  design tunnelled unknown upgrades raw AND stamped `x-worca-front-secret` on them, so an outer upgrade to the internal
  `/__worca/bus` would have arrived from loopback with the real secret. Refuse the internal prefix before forwarding, and
  make the internal handler refuse anything that carries the "forwarded" marker header.
- **Anything the CLI restarts after a self-update reads stale constants.** `PKG_VERSION` (`src/cli/worca-cc.mjs:96`) is read
  at import; `superviseUi` (`src/core/ui-supervisor.mjs:17-19`) re-calls the same closure in the OLD process after exit 75,
  and `uiStart` builds `env` once (`:1052-1057`). A per-start value (a version to compare, a binary path) must be re-read
  from disk inside the closure.
- **`WORCA_HOST_PID` names ONE pid** (`src/core/host-guard.mjs:263`, literal-kill check `:232-234`); every engine passes
  Node's `process.pid` and `spawn.mjs:146` stamps it. A second host process (a front, a supervisor) is killable by agents
  unless the guard takes a list. `checkAskCommand`'s `serverPort` (`ui/server.mjs:6493`) refuses one port the same way.
- **Node's shutdown waits `drainTimeoutMs() + 8 s + 5 s`** (`:10586-10589`, `SHUTDOWN_STEPS_MS` `:10428`), and
  `WORCA_DRAIN_TIMEOUT_MS` goes up to 600 s (`src/core/drain.mjs:17-18`, `boundedMs` `:39-43`). A parent's kill timer must
  derive from the same env, never a fixed 30 s.
- **The ingress routes sit BEFORE every guard** (`:1819`, `:1868`, `:1893` vs G4 at `:1950`): a chain run in shadow on them
  logs a mismatch on every webhook.
- **`updatePort()` (`:978`) is `server.address().port`**, and feeds the About card's start command
  (`ui/routes/shell/app-update.mjs:49,62`), the update record (`:8094-8096`, printed by `ui-supervisor.mjs:48`) and
  `previewRefusal`'s `self` (`:6773`). Anything that moves Node off its public port must fix these, not only `/api/health`.
- **`test/event-golden-replay.test.mjs` is NOT an engine-normalizer oracle**: it reads `test/fixtures/{ask,hooks}` only
  (`:76`, `:107`) and its 55 goldens are `replayOrchestrator`/`replayAsk` output. Per-adapter fixtures are read by
  `test/<engine>-adapter.test.mjs`.
- **The ci.yml `changes` job** (`:51-66`) checks out at depth 1 with no Node: a `git diff origin/dev...HEAD` step there
  needs `fetch-depth: 0` and `setup-node`. Its `code` filter is `'**'` minus `'!docs/**'`, so new paths need no entry.
- **`bootMaintenance()` is un-awaited but its synchronous head runs `reconcileStaleRunning` → `getDb()`** (`:10152-10159`,
  `src/core/artifacts.mjs:1975`) before `server.listen`, so the ladder HAS run by listen time; cite that, not "nothing
  calls getDb()".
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

**Front tier (`node tools/test.mjs --target front`, landed 2026-12-15):**
- An attached front (`worca-server --attach`) serves `/web/*` ITSELF from its package root = its cwd when
  `<cwd>/web/dist/.vite/manifest.json` exists; started from the checkout it answered `test/web-build.test.mjs`'s fixture
  app with the real `web/dist` (404 vs 200). `FrontedServer` spawns it with `cwd` = an empty temp dir, WORCA_HOME absolute.
- Under spawnUiServer `child.pid` is the FRONT; Node is its child. DB `owner_pid` and an attached server's
  `/api/health` pid are Node's: compare with `serverPid(child)` (`test/helpers/spawn-ui-server.mjs`). A row that fakes
  `sock.remoteAddress` (`api-agent-caller-gate` X1, `onPlainServer`) or plays the front itself (`front-link`'s health row)
  needs a plain `http.createServer(mod.app)`, never `appServer`: behind the front Node reads the peer from the front's
  header. A spawned-boot `until` on one log line must accept the front's listening line coming after Node's own lines.
  All fixed by the integration task; the tier is 1438/1438 minus 2 skips (2026-12-15).
- **House guards a sibling task's scoped runs never select, red only in the full suite:** `public-assets` "no test or tool
  reaches … ui/server.mjs" (`directReads`) flags a `readFileSync` within 2 lines of a `'ui/server.mjs'` / `'ui','server.mjs'`
  literal, AND any read line naming a variable once assigned that path (`const server = join(root,'ui','server.mjs')` made
  "server log" text near a log read a hit). Read the source with `readServerSource(join(root,'ui'), { routes: false })`,
  name path variables `script`, or import `SERVER` from the spawn helper. `windows-paths` refuses
  `new URL(…, import.meta.url).pathname` in any tool (`fileURLToPath`). `git-capability-api`'s boot-order row pins the
  `server.listen(` text literally.
- macOS: SIGKILL of the front ends Node only after ~15 s (bus link lost); Linux uses PDEATHSIG. 127.0.0.2 is not
  bindable off Linux (EADDRNOTAVAIL). `POST /api/preview/sessions` answers 201, not 200.
