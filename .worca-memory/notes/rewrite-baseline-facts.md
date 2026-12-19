---
name: rewrite-baseline-facts
description: Baseline facts (1d5a04c63) that Rust + React rewrite plans keep getting wrong, and what "lift from 3f21a02f5" really gives. Read before writing or refining any
updated: 2026-12-19T07:59:52.066Z
author: Denislav Prinov
---

Checked 2026-12-19 on the Foundation plan refine (8 research lanes, then re-read). Beside the team note
[[rewrite-inventory-traps]].

**"Lift as is from `3f21a02f5`" does not build.** Those crates were a Rust front before a Node server.
- `worca-settings` imports `worca-shared` (`engine_switch`, `twin`) and depends on `worca-secrets` (so secrets is
  built BEFORE settings). `worca-db` tests read an unlifted `tests/fixtures/schema.sql`. The spawn files import
  `crate::adapter`, `classify`, `exec_env`, `invocation`. `worca-server/src/lib.rs` declares `forward`, `owners`,
  `supervise`, `ui_instance`, `upgrade`; its `static_web.rs` and `args.rs` are the Node front's.
- `Viewer` there is an enum; `RequestCtx` lives in `worca-core`. `3f21a02f5` is an object in the store, on no branch
  and not an ancestor of dev: `git cat-file -e 3f21a02f5` fails on a fresh clone and in CI.
- A crate below `worca-core` cannot take `Core`: write plain functions and wrap them in `worca-core`.

**Server facts plans state wrongly.**
- A POST to `/api/settings` that names NO known key clears `root` (`ui/server.mjs:8361`, judged against ALL of
  `SETTINGS_POST_KEYS` + retired). Judging it against "keys registered so far" wipes a person's root.
- Fresh install = `!welcomeSeen` with no project and no pipeline, derived each call (`ui/server.mjs:2299-2313`), not
  "the DB was just created". The vault is ON by default: `/api/secrets/status`, `/check` and `worca secrets status`
  read the real OS key store, so a captured transcript is host-dependent unless `secretVault.enabled` is false.
- `store_meta` needs `kind` (NOT NULL). The DB is opened at boot by `graduateAutomations`, but a bad one has no exit code of its own. A ladder-upgraded v118 file
  keeps `shape_*` tables and extra columns a fresh one lacks. Rung regex must not require `)`: v113 is
  `if (current < 113 || devStamped113)` (82 rungs).
- `ui/server.mjs` reads no argv (port = `PORT`). Unknown `/api` path = Express's HTML 404 page. Per-route
  `requireFlag` can run before the route's own body parser (`:2107`). 26 git-only routes. Shutdown sends no close frame.
- Cloudflare Access certs URL is fixed (`src/core/cf-access.mjs:27`): no fixture can fake it.

**CLI.** Bare `worca` prints "Provide a task…" on stderr, exit 2 (not help). No uniform unknown-flag text.
`list`, `remove`, `doctor` do real work under `--help`. `ui start` never reads the `ui.json` port.

**Web.** The nav is a left sidebar (`aside.sidebar#side-rail`, `ui/public/shell/sidebar.html`), `header.topnav` is
only the top bar. No `#settings-general` (panes are `.settings-pane[data-tab]`). A full-page visual compare with
the Node build cannot pass until every plan's cards and nav items exist: compare per region.

**CI.** Copy the `if:` line of `cdp`/`extension`/`docker`, never `test-slow`'s: that one needs `outputs.engine`,
whose filter has no `crates/ web/ rewrite/`, and `tools/ci-gate.mjs` counts a skipped job as passed.
`tools/readiness/e2e.mjs` runs every `e2e:*` npm script, so do not name a new-build script `e2e:…`.

**Second pass (same day, 10 lanes): more that "reads right" and is wrong.**
- Lift: `crates/worca-server/Cargo.toml` has `[[bin]] path = "src/main.rs"`; without `main.rs` Cargo refuses the WHOLE
  workspace. `worca-shared/src/engine_switch.rs` and `no_project.rs`, and `worca-settings/src/cascade.rs:17` (library
  code, not only its test), import `twin`. Hosted sign-in (CF Access, issuer, JWKS cache, trusted proxies) is ALREADY in
  the lifted `guards/identity.rs` / `peer.rs`; the guard chain is the struct `Guards::check(&GuardRequest) -> Verdict`.
  The lifted code is formatted at rustfmt's default width: a `rustfmt.toml` with another width breaks `fmt --check`.
- Shrinkwrap: adding Vite moves the dev-only `source-map-js` 1.2.2 → 1.3.0, so "no base package changed" cannot pass;
  pin only the non-`dev` keys.
- Server: the identity check is skipped for a caller on this box in EVERY mode (`ui/server.mjs:852-862`). `flags` in
  `POST /api/settings` DOES send the `flags` frame (`:8389`). `settings.json` is re-read on every use (no cache). The
  database is opened at boot (`graduateAutomations`, `:10508`). `bootMaintenance` is started, never awaited (`:10591`).
  Stop steps run together under one 8 s timer. `/vendor/speech/*` serve files downloaded at run time (not bundleable),
  and the SPA fallback skips `/vendor`. Keep-alive is 65 s (`src/core/ui-instance.mjs:98-102`). An extension socket
  accepts only `subscribe` with `threadId`. A wrong method on a known path is Express's 404 page, not 405.
- CLI: `stopUi` never signals a server `ui.json` does not name (exit 1 with a line). `ui start` on a busy port spawns
  nothing. `PORT=0` reads as 4317 in the CLI, so a captured `ui` scenario needs an explicit free `--port`. `-h` is
  honoured only after the whole line parsed; the typo guard walks the CONSTANT list `[...SUBCOMMANDS, 'help',
  'version']`, so a partly built CLI must refuse an unbuilt command instead of running it as a prompt.
- `WORCA_HOME` is the BASE folder (data in `<WORCA_HOME>/.worca-cc`); `settings.json` is always `$HOME/.worca-cc/`.
  A capture inherits the caller's env: `NODE_TEST_CONTEXT`, `WORCA_AGENT_USER`, `WORCA_FLAGS`, `WORCA_GIT` change
  answers, so spawn with an env allowlist.
- Inventory: `git ls-files 'e2e/**/*.spec.*'` misses the top-level spec (add `'e2e/*.spec.*'`); a rule glob with a `*`
  in the middle never matches (only a trailing `*` is special); `worca help` lists subcommand flags too.
- The sibling plans and the briefs live in the PLANNING run's folder
  (`<store>/pipelines/18-12-26-plan-worca-complete-rewrite-bcf1f206/{p*-plan.md,tasks/}`), not in a build run's.
