---
name: front-register-build-time
description: Read before planning or running anything that serves a migration group from Rust "with a register copy" (slice gate, front tests, parity against the front).
paths: tools/migration/**, crates/worca-server/**, migration/owners.json
updated: 2026-12-15T04:30:09.036Z
author: Denislav Prinov
---

**worca-server has no runtime register override.** `crates/worca-server/src/owners.rs` embeds the register with
`include_str!("../../../migration/owners.json")`; there is no env var or flag to point the binary at another file
(`WORCA_FRONT_FORWARD` can only send MORE groups to Node, never mount one). A plan line like "run the group's tests
against the Rust handlers with a register copy that sets the group to `shadow`" therefore means building a separate
binary from that copy.

- How `tools/migration/slice-gate.mjs` does it (`front-build` check): copy `Cargo.toml`, `Cargo.lock`,
  `rust-toolchain.toml`, `crates/` and `migration/` to a mkdtemp scratch tree, rewrite the group's state there, and
  `cargo build -p worca-server --target-dir <checkout>/target/slice-gate` from the scratch tree (`/target/` is
  gitignored). Then pass `WORCA_SERVER_BIN=<target>/debug/worca-server` to `tools/test.mjs --target front`,
  `npm run parity` (`front:`/`front-node:` targets honour it) and the proofs (`WORCA_SERVER_FRONT=rust`).
- Never rewrite `migration/owners.json` in the checkout to get a build: a killed run leaves the state flipped.
- No crate includes any other file from outside `crates/` at build time (`worca-db` includes only its own
  `tests/fixtures/schema.sql`), so those five entries are the whole build input.
