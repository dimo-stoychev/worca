---
name: rewrite-baseline-facts
description: Baseline facts (1d5a04c63) that Rust + React rewrite plans keep getting wrong, and what "lift from 3f21a02f5" really gives. Read before writing or refining any
updated: 2026-12-19T07:06:08.709Z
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
- `store_meta` needs `kind` (NOT NULL). The DB opens lazily (no boot exit code for it). A ladder-upgraded v118 file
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
