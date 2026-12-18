---
name: rewrite-inventory-traps
description: Read before counting worca's routes, frames or web tooling for the Rust + React rewrite plans (inventory, parity, or a split of the rewrite).
updated: 2026-12-18T20:16:53.564Z
author: Denislav Prinov
---

Checked 2026-12-18 at `1d5a04c63` (Rust + React rewrite planning run).

**A literal route scan undercounts.** `tools/parity/route-classes.json` has 685 keys, and it is the canonical list.
A scan of `app|router|r.<verb>('/…')` in `ui/routes` and `ui/server.mjs` finds only about 536. The routes it misses
are registered from helper modules or route tables:
- `REQUIREMENTS_ROUTES` (`src/core/requirements/routes.mjs`, 70);
- `DESIGN_ROUTES` plus `export-routes.mjs` and `preview-gate.mjs` (24);
- `route(...)` in `src/core/workflow-tests/routes.mjs` and `criteria-routes.mjs` (36);
- `src/core/workflow-versions-routes.mjs` (6);
- `src/core/ticket-updates-routes.mjs`, mounted from `ui/routes/marketplace/plugins.mjs` (4).

The earlier migration plans hit this.

**Frames the old plan set never named:** `alternatives`, `channel-status` (`ui/server.mjs` ~:4840), `night-decision` and
`artifact-gone`. The server sends about 100 distinct types. The browser sends 6: `subscribe`, `unsubscribe`, and four
`term-*` types.

**No `web/` tree exists on dev.** There is no `web/vitest.config.ts` and no `npm run test:web` on any ref. The team note
`shrinkwrap-tracked-dev-deps` describes them, and a research lane repeated that claim. The only `web/` is the Vite
skeleton on `worca-cc/foundation-and-side-by-side-running-2cfd40e8` (3f21a02f5), and it has vitest in devDependencies
but no config and no test.

**That branch builds.** On 2026-12-18 a scratch copy passed `cargo check --workspace --all-targets` with 0 warnings and
`cargo test --workspace` with 277 tests, also under `WORCA_NODE_PARITY=1`. A `git archive 3f21a02f5` scratch needs
more than `Cargo.* rust-toolchain.toml crates`: `migration/` (worca-server `include_str!`s `owners.json`, else no
build), `src/core/db.mjs` (schema_version.rs) and `test/fixtures/` (event_golden reads `<engine>/*.jsonl`); without
`--no-fail-fast` the first red binary hides the rest. It pins Rust 1.100.1 in
`rust-toolchain.toml`. This host also has 1.99.1 as the default. CI on dev has no Rust job, and no Windows or macOS
job of any kind.
