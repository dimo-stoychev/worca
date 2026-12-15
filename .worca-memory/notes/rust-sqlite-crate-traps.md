---
name: rust-sqlite-crate-traps
description: Read before writing or reviewing Rust code or tests over worca-cc.db (crates/worca-db and every crate preparing SQL against it).
paths: crates/**
updated: 2026-12-15T00:16:17.438Z
author: Denislav Prinov
---

Found while building `crates/worca-db` (2026-12-15, foundation plan task 6).

- **Bundled rusqlite turns foreign keys on by default.** `libsqlite3-sys` builds its bundled SQLite with
  `-DSQLITE_DEFAULT_FOREIGN_KEYS=1` (its `build.rs`), so `PRAGMA foreign_keys` reads `1` even with no pragma. A test
  "the pragmas read back as wal, 5000, 1, 1" does NOT pin `PRAGMA foreign_keys = ON`: deleting it is an equivalent
  mutant. Don't ask for a red row; Node's `node:sqlite` has no such default, so keep the pragma for parity.
- **`ffi::Error::extended_code` is `NonZeroI32`** in libsqlite3-sys 0.41 (rusqlite 0.44): compare `.get()`.
- **`sqlite_master.sql` keeps the DDL's `--` comments** (32 of Node's v118 entries carry them). Collapsing whitespace
  without stripping comments outside quotes turns the rest of a statement into a comment. `normalizeSql` in
  `tools/migration/schema-snapshot.mjs` does it right; reuse it.
- **Home folders:** Rust's `worca_store::db_path(home)` and the `node-probe.mjs` db subcommands take the `.worca-cc`
  folder itself, but Node's `WORCA_HOME` is its PARENT (`worcaHome()` = `<WORCA_HOME>/.worca-cc`). A probe given
  `<tmp>/x` builds `<tmp>/x/.worca-cc/worca-cc.db`, which Rust never finds; the probes refuse a home not named
  `.worca-cc`.
- SQLite floor (docs/migration.md § 9): rusqlite 0.44.0 bundles 3.55.0; Node 22.19.0's `node:sqlite` is 3.50.4
  (checked with `npm install node@22.19.0` in a scratch folder, `process.versions.sqlite`).
