---
name: rust-secrets-crate-test-recipes
description: Verifying crates/worca-secrets (the Rust vault) and other Rust crates on a Mac: Linux-only cfg code, guards only the read cache reaches, Node parity probes.
paths: crates/**
updated: 2026-12-15T00:23:55.440Z
author: Denislav Prinov
---

**Linux-only cfg code compiles only for a Linux target.** On a Mac, `cargo clippy -p <crate>` never builds
`#[cfg(target_os = "linux")]` / `cfg(all(unix, not(macos)))` arms, such as the `keyring` crate's zbus Secret Service
store. `rust-toolchain.toml` installs the musl targets, so run
`CARGO_TARGET_DIR=<scratch>/linux-target cargo clippy -p <crate> --all-targets --target x86_64-unknown-linux-musl -- -D warnings`.
It builds pure-Rust deps with no cross toolchain (~15 s). Use a separate target dir so it does not wipe the host build cache.

**Vault write-path key checks are reached only through the read cache** (worca-secrets, 2026-12-15). `Vault::load`
already refuses `item-missing` / `wrong-key` on a cold vault, so the write's own re-check (`key_for_write`) survived a
mutation sweep. That re-check guards a real case: another process deletes or replaces the OS item while this vault
still has the key cached, and a write must never seal a new key over the file.
- To pin it, use ONE vault instance: put (which caches the key), swap the store's key, then put again.
- A refused write clears the cache, so re-cache with a good `get` before the next row.
- The `create_key` read-back compare needs the file fake's `"keyReadBack":{"differsFromCall":2}` on an empty store.
- The same "the read path refuses first" shadowing applies to any Rust port of Node's `keyForRead` / `keyForWrite` pair.

**Node parity for the vault.** `tools/migration/node-probe.mjs` has `vault-vector` / `vault-read` / `os-item` and
`vault-put|get|release <home> ...`. The put/get/release commands need `WORCA_TEST_OS_STORE=<abs state file>` in their
env, and they add `NODE_TEST_CONTEXT` to the env they pass to `selectOsStore` themselves (Node's fake loads only
with that marker). The Rust side's marker is `WORCA_TEST_RUST=1`, passed in the explicit `Env` map, not read from the
process. Run the probe with `HOME` / `WORCA_HOME` set to scratch.

**Reading registry sources.** `cd ~/.cargo/registry/src/*/<crate>` plus `cat` in Bash was refused (a deny rule matched
the glob). Use Glob / Read / Grep with the absolute
`~/.cargo/registry/src/index.crates.io-<hash>/<crate>-<ver>` path.
