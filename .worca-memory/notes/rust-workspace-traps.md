---
name: rust-workspace-traps
description: Traps in the cargo workspace (Cargo.toml, crates/*) and its CI job: cargo 1.100 unused-dep lints on stub crates, what Cargo.lock holds, pinning a new action, an
paths: Cargo.toml, Cargo.lock, rust-toolchain.toml, crates/**, tools/sync-cargo-version.mjs, .github/workflows/ci.yml
updated: 2026-12-14T23:38:24.874Z
author: Denislav Prinov
---
Seen 2026-12-15 (foundation task p1t2, toolchain 1.100.1).

- **Cargo 1.100 warns about unused dependencies by default**: `cargo::unused_dependencies` for a member dependency the
  crate never names, and `cargo::unused_workspace_dependencies` for a `[workspace.dependencies]` entry no member uses.
  Clippy `-D warnings` does NOT turn these manifest lints into errors (the exit code stays 0), so a green check can hide
  27 warnings. The workspace handles them like this:
  - a stub marks each internal dependency `use worca_x as _;`; delete that line once the crate really calls it;
  - every crate has `[lints] workspace = true`; without it cargo warns "missing `[lints]` to inherit";
  - the root has `[workspace.lints.cargo] unused_workspace_dependencies = "allow"`.

  A new crate needs all three, or the warnings come back.
- **Cargo.lock locks a workspace dependency only once a member uses it.** At p1t2 it held just the 10 workspace crates.
  The first task that adds `tokio.workspace = true` (or any other) changes Cargo.lock. To check versions or features
  without touching the workspace, run `cargo generate-lockfile` in a scratch crate that lists them all. That finds a bad
  feature name (keyring 4 refuses `store/feature` slash features: use its `v1` feature).
- **`rust-toolchain.toml` takes effect in every cargo call in the repo.** rustup auto-installs the pinned version and its
  targets on the first `cargo` (the local default 1.99.1 was replaced by 1.100.1 at once). In CI, `rustup toolchain
  install` with no argument reads the file.
- **Every `uses:` must be `owner/repo@<40-hex commit>  # v<tag>`** (`test/supply-chain.test.mjs` "every third-party
  action is pinned by full commit SHA"). An annotated tag needs two lookups:
  - `gh api repos/<o>/<r>/git/ref/tags/<tag>` gives the tag object;
  - `gh api repos/<o>/<r>/git/tags/<sha>` gives the commit.

  Example: Swatinem/rust-cache v2.9.3 is `d1527c8f67ef9af357290475d4af4b0fab8f12e0`.
- **A setup-node step must use `node-version-file: .nvmrc`** (supply-chain "one Node"). Only ci.yml's `test-fast` may
  use `${{ matrix.node }}`: the test counts exactly one matrix job. A job that "installs Node 24" uses `.nvmrc` (it holds
  `24`). An OS matrix is free.
- **The `gateProblems` row (`test/tools-test-runner.test.mjs` "the real workflow has no gate problem") is GREEN while a
  planned job is missing.** It checks only jobs that exist. A task file's "confirm the row is red first" cannot hold. Pin
  the new job by importing the exported `gateProblems` with a `node:test` stub (a `registerHooks` resolve hook) and
  mutating a parsed copy: drop it from `ci-gate.needs`, drop its `needs`, drop either `if` clause, swap the order.
