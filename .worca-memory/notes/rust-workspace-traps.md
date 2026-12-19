---
name: rust-workspace-traps
description: Touching the cargo workspace or Rust skeleton branch, ci.yml jobs, release wiring, Linux-only cfg, a mutation sweep, worca-secrets or a tools/*.mjs main
paths: Cargo.toml, Cargo.lock, rust-toolchain.toml, crates/**, tools/**, .github/workflows/ci.yml, test/tiers.json
updated: 2026-12-19T14:07:34.108Z
author: Denislav Prinov
---

## Workspace (toolchain 1.100.1)
- **Cargo 1.100 warns about unused dependencies by default**, and clippy `-D warnings` does NOT fail on these manifest
  lints. A new crate needs: `use worca_x as _;` per internal dependency a stub doesn't call yet (delete once it does)
  and `[lints] workspace = true`; the root keeps `[workspace.lints.cargo] unused_workspace_dependencies = "allow"`.
- Cargo.lock locks a workspace dependency only once a member uses it. Check versions or features with
  `cargo generate-lockfile` in a scratch crate (keyring 4 refuses slash features: use its `v1` feature).
- **Parallel crate tasks in one tree** (checked 2026-12-19, cargo 1.99): a root `[workspace.dependencies]` path entry
  whose folder is missing is ignored, so a decomposer pre-adds every crate's entry once. But a `crates/<x>/` folder with
  no `Cargo.toml`, a manifest that does not parse, or one inheriting a missing workspace dep fails EVERY cargo call in
  the tree: write each manifest first, final form, by `mv`. A plain file under `crates/` (`.gitattributes`) is fine.
- `rust-toolchain.toml` takes effect in every cargo call (rustup auto-installs it); in CI `rustup toolchain install`
  with no argument reads it.
- **reqwest 0.13 has no `rustls-tls` feature** (plans still name it) and `rustls` pulls aws-lc-rs, against the ring-only
  pin. Use `rustls-no-provider`; building a Client then PANICS unless `worca_core::core::ensure_crypto_provider()` ran.
  `grep -c 'name = "aws-lc' Cargo.lock` must stay 0 after adding any TLS crate.
- **A mutation sweep with `CARGO_TARGET_DIR=<worktree>/target` poisons the worktree's build** (same unit hash; the next
  `cargo test` can run the last mutant). Afterwards `touch` every mutated crate's `src/*.rs`, or give the copy its own
  target dir. A fix pass whose first `cargo test` is red in code it didn't touch: `grep CARGO_TARGET_DIR
  <scratch>/review*/*.sh`, `touch` the crate, rerun. A scratch copy also needs the files crates `include_str!` from
  outside `crates/`: `migration/` on 3f21a02f5, but on the foundation/app-shell line there is NO `migration/` (tar
  fails) and worca-api needs `rewrite/inventory/` (`routes/mod.rs` reads `plans.json`); check with `grep -rn
  'include_str!' crates | grep '\.\./\.\./'`. A tar copy under `.scratch`
  with `CARGO_TARGET_DIR=<scratch>/target` costs ~1 min, then ~5 s per mutant; mutant anchors match the text AFTER
  `cargo fmt` (the `ENGINES` table stays one row per engine under `#[rustfmt::skip]`). Give each mutant EVERY test
  binary that may hold its row: a call-site mutant in `src/core.rs` survived a `--lib`-only run although
  `tests/registry.rs` killed it.
- **The Rust skeleton branch builds** (`worca-cc/foundation-and-side-by-side-running-2cfd40e8`, 3f21a02f5, 2026-12-18):
  `cargo check --workspace --all-targets` 0 warnings, `cargo test --workspace` 277 tests, also under
  `WORCA_NODE_PARITY=1`. To test a `git archive` scratch, `Cargo.* rust-toolchain.toml crates` is not enough: add
  `migration/` (worca-server `include_str!`s `owners.json`, else no build), `src/core/db.mjs` (schema_version.rs) and
  `test/fixtures/` (event_golden reads `<engine>/*.jsonl`); without `--no-fail-fast` the first red binary hides the
  rest. This host's default toolchain is 1.99.1.
- **Linux-only cfg arms never build for the host**, and this Mac has no C or Windows cross toolchain (Windows code can
  only be checked in CI, and `dev`'s CI had no Rust, Windows or macOS job on 2026-12-18). A crate with pure-Rust deps (keyring's zbus store): `CARGO_TARGET_DIR=<scratch>/linux-target cargo
  clippy -p <crate> --all-targets --target x86_64-unknown-linux-musl -- -D warnings` (~15 s). ring and libsqlite3-sys fail
  in their build scripts: check such code in a scratch crate depending only on tokio + libc with
  `cargo +1.100.1 check --offline --target x86_64-unknown-linux-musl`.

## CI
- The `changes` job checks out at depth 1 with no Node (a `git diff origin/dev...HEAD` there needs `fetch-depth: 0` +
  `setup-node`), runs on PRs only, outputs `engine` and `code` only, and its `code` filter is `'**'` minus `docs/**`.
  `slow` entries of `test/tiers.json` are mirrored in ci.yml's filter.
- `gateProblems` requires of every job `needs: changes`, an `if` with `!cancelled()` and
  `needs.changes.outputs.code != 'false'`, and its id in `ci-gate.needs` in file order.
- Every `uses:` is `owner/repo@<40-hex commit>  # v<tag>` (`test/supply-chain.test.mjs`). An annotated tag needs two
  lookups: `gh api repos/<o>/<r>/git/ref/tags/<tag>`, then `gh api repos/<o>/<r>/git/tags/<sha>`.
- A setup-node step uses `node-version-file: .nvmrc` (holds `24`); only `test-fast` may use `${{ matrix.node }}` (the
  test counts one matrix job). An OS matrix is free.
- **The `gateProblems` row (`test/tools-test-runner.test.mjs`) is GREEN while a planned job is missing** (it checks only
  existing jobs). Pin a new job by importing `gateProblems` with a `node:test` stub (a `registerHooks` resolve hook) and
  mutating a parsed copy: drop it from `ci-gate.needs`, drop its `needs`, drop either `if` clause, swap the order.

## Release wiring for the binaries
- **`pipx install cargo-zigbuild` gives no `zig`** (`Failed to find zig`): keep the pipx install and set
  `CARGO_ZIGBUILD_PYTHON_PATH="$(pipx environment --value PIPX_LOCAL_VENVS)/cargo-zigbuild/bin/python"` (`export` in the
  step, or `>> "$GITHUB_ENV"` for a later one). `test/front-packages.test.mjs` pins it; a substring pin would pass
  `X_CARGO_ZIGBUILD_PYTHON_PATH`, so it checks the `export`/`echo` word.
- **Every file the `version` npm script touches must be in `tools/release-ci-verdict.mjs` `VERSION_FILES`** with a
  stripper for its version field, or no release reuses dev CI. That includes `Cargo.lock` (re-sync with
  `cargo update -w --offline`), else the release skill's porcelain guard refuses.
- Check runner labels against GitHub's current list before pinning a matrix leg (`macos-13` was retired Dec 2025);
  `test/front-packages.test.mjs` pins the matrix, so change both.

## tools/*.mjs main check
`if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();` never matches through a
symlinked path (`tools` linked into scratch, `/tmp` -> `/private/tmp`): exit 0, no output, nothing done. Write
`pathToFileURL(realpathSync(process.argv[1])).href` as `tools/check-pack.mjs` does. `sync-cargo-version.mjs` and
`docker-build.mjs` still use the plain form. When a CLI dry run prints nothing, suspect this first.

## worca-secrets
- **The vault's write-path key re-check (`key_for_write`) is reached only through the read cache** (`Vault::load`
  refuses first on a cold vault); it guards another process replacing the OS item. Pin with ONE vault instance: put,
  swap the store's key, put again; a refused write clears the cache, so re-cache with a good `get`. The `create_key`
  read-back compare needs the fake's `"keyReadBack":{"differsFromCall":2}` on an empty store. Any Rust port of Node's
  `keyForRead` / `keyForWrite` has the same shadowing.
- Node parity: on the app-shell line `tools/migration/node-probe.mjs` does NOT exist (only on 3f21a02f5); the vault
  goldens come from `node rewrite/tools/goldens/vault.mjs` and are pasted as constants into `tests/envelope.rs` /
  `tests/os_store_select.rs`. The Rust fake marker is `WORCA_TEST_RUST=1` in the explicit `Env` map.
- **`test_fake` sits behind `cfg(any(test, feature = "test-fake"))`, turned on by a self dev-dependency**: every
  `--all-targets` or test build unifies the feature, so only `cargo clippy -p worca-secrets --lib -- -D warnings` shows
  a plain build's dead code. To prove a gated string is gone, grep a LINKED binary: the `.rlib` keeps doc comments in
  its metadata. `last_status()` is process-global: test rows writing it must hold one shared mutex, or parallel rows
  race (1 run in ~5).
- `cd ~/.cargo/registry/src/*/<crate>` plus `cat` in Bash is refused by a deny rule: Glob / Read / Grep the absolute
  `~/.cargo/registry/src/index.crates.io-<hash>/<crate>-<ver>` path.
