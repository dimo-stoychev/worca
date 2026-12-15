---
name: rust-workspace-traps
description: Traps in the cargo workspace (Cargo.toml, crates/*) and its CI job: cargo 1.100 unused-dep lints on stub crates, what Cargo.lock holds, pinning a new action, an
paths: Cargo.toml, Cargo.lock, rust-toolchain.toml, crates/**, tools/sync-cargo-version.mjs, .github/workflows/ci.yml
updated: 2026-12-15T11:28:06.220Z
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
- **reqwest 0.13 has no `rustls-tls` feature** (plans still name it). `rustls` pulls aws-lc-rs (C toolchain, against
  the ring-only pin); the workspace uses `rustls-no-provider`, and building a Client then PANICS unless a rustls provider
  is installed: `worca_core::core::ensure_crypto_provider()` installs ring once (`#[allow(deprecated)]`: rustls 0.23.48
  deprecated `crypto::ring::default_provider` for lacking post-quantum kx). Check `grep -c 'name = "aws-lc' Cargo.lock`
  stays 0 after adding any TLS crate.
- **A Rust mutation sweep on a scratch copy with `CARGO_TARGET_DIR=<worktree>/target` poisons the worktree's build.**
  Workspace crates get the same unit hash from either path, and the last mutant's artifact is what the target holds; the
  next `cargo test` in the worktree can run THAT code (seen 2026-12-15, p9t2: a `join(";")` mutant made a worktree row
  red after the sweep). Sharing the target is worth it (deps stay built, ~5 s per mutant), but afterwards `touch` every
  mutated crate's `src/*.rs` in the worktree before the final run, or give the copy its own target dir.
  A REVIEWER's sweep does the same to the next fix cycle (review cycle 2: its `close_after` mutant was still in
  `target/debug`, so the fix pass's new pin row went red on correct source). A fix pass whose first `cargo test` is red
  in code it did not touch: `grep CARGO_TARGET_DIR <scratch>/review*/*.sh`, `touch` the crate, rerun before debugging.
  A scratch copy also needs `migration/` (`worca-server` `include_str!`s `migration/owners.json`).

**Release and CI wiring for the binaries (review cycle 1, 2026-12-15; each would have cost a release or a red gate):**
- **`pipx install cargo-zigbuild` gives no `zig`.** cargo-zigbuild finds zig as a `zig` binary on PATH or through
  `python3 -m ziglang`; pipx keeps `ziglang` inside its venv and exposes only the `cargo-zigbuild` binary, so every
  `cargo zigbuild` step then fails `Error: Failed to find zig` (probed with a venv install and a system-only PATH). The
  fix the workflows use (verified in a venv, fix cycle 1): keep the pipx install and point cargo-zigbuild at the venv's
  own python, `CARGO_ZIGBUILD_PYTHON_PATH="$(pipx environment --value PIPX_LOCAL_VENVS)/cargo-zigbuild/bin/python"`
  (`export` in the same step, or `>> "$GITHUB_ENV"` for a later one). `test/front-packages.test.mjs` pins it per install;
  a pin that only checks a substring passes `X_CARGO_ZIGBUILD_PYTHON_PATH=…`, so it checks the `export`/`echo` word.
- **Every file the `version` npm script touches must be in `tools/release-ci-verdict.mjs` `VERSION_FILES`** (with a
  stripper for its version field), or `versionOnlyChange` answers "changes more than the version" and no release reuses dev
  CI. `Cargo.lock` records every workspace member's version too: a bump must re-sync it (`cargo update -w --offline`) and
  add it to the same list, else the first cargo command dirties the tree and the release skill's porcelain guard refuses.
- **Check runner labels against GitHub's current list before pinning a matrix leg.** `macos-13` (the only Intel runner the
  plan knew) was retired in December 2025; `test/front-packages.test.mjs` pins the matrix, so a stale label fails both the
  release and the test when corrected in one place only.
