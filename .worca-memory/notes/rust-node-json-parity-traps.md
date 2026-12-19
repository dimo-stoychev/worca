---
name: rust-node-json-parity-traps
description: Writing Rust that must match Node (JSON byte for byte, paths, keys, SQL over worca-cc.db) or porting a JS module to a crate with twin fixtures
paths: crates/**, tools/migration/twin-fixtures.mjs, migration/twins/**
updated: 2026-12-19T12:39:45.030Z
author: Denislav Prinov
---

## JSON, paths, git
Each was found by a parity test against `node tools/migration/node-probe.mjs`.
- **serde_json's default float parser is not correctly rounded** (one ulp off on `123456789012345680000`). A crate that
  parses Node-written JSON and writes it back needs `serde_json = { workspace = true, features = ["float_roundtrip"] }`
  in its own manifest (the workspace entry has only `preserve_order`). Integers past 2^53 must print as the double JS
  reads (`worca_store::js_number(n.as_f64())`).
- **`preserve_order` is not JS key order**: JS puts array-index keys (`"0"` .. `"4294967294"`, canonical text) first, in
  numeric order. Write with `worca_store::to_js_json_pretty`, never `serde_json::to_string_pretty` (which also gets
  `1e21` (JS `1e+21`), `-0` (JS `0`) and `1.0` (JS `1`) wrong).
- **`Map::remove` under `preserve_order` is `swap_remove`** (moves the LAST key into the hole). Port `delete o.k` or
  `{ ...rest }` with `shift_remove`. `insert` on an existing key keeps its slot, as a spread does; a JS `k: undefined`
  override is `shift_remove`, not `Null`.
- **Node's (JS) `realpathSync` keeps the spelled case**; `std::fs::canonicalize` returns the on-disk case on APFS/NTFS,
  so hashed keys differ. Use `worca_store::js_realpath`. Only a fixture spelled in another case (`my app` for `My App`)
  catches it; symlink fixtures do not.
  The result is TWO keys for two spellings of one real folder (same slug, different hash), not one: a plan that
  says "two spellings give one key" is wrong (measured 2026-12-19, p3t3). Inside a link into a repo the key follows
  git: a relative `../.git` is resolved against the SPELLED path (the link's folder becomes the root).
- **`gitAvailable()` is false in a fresh Node process until something awaits `gitState()`**: a probe calling
  `projectKey` without it gets the no-git fallback, not the repository root.
  `worca_store::git_available()` ports this exactly since p3t3 (no lazy probe): a Rust test or command that reads a
  project key must `await worca_store::refresh_git_state()` first.

## SQLite (worca-db and any crate preparing SQL against worca-cc.db)
- Bundled rusqlite turns foreign keys on by default (`-DSQLITE_DEFAULT_FOREIGN_KEYS=1`): deleting `PRAGMA foreign_keys =
  ON` is an equivalent mutant, don't ask for a red row. Keep the pragma (Node's `node:sqlite` has no such default).
- `ffi::Error::extended_code` is `NonZeroI32` (libsqlite3-sys 0.41, rusqlite 0.44): compare `.get()`.
- `sqlite_master.sql` keeps the DDL's `--` comments, so collapsing whitespace without stripping comments outside quotes
  comments out the rest of a statement. Reuse `normalizeSql` (now `rewrite/tools/schema-snapshot.mjs`; the Rust port
  is `worca_db::schema::normalize_sql`).
- **Read `user_version` before any pragma.** `PRAGMA journal_mode = WAL` rewrites a rollback-journal file's header
  (bytes and mtime change), so worca-db's "Nothing was changed" refusal (`tests/refuse.rs` checks bytes, mtime and the
  folder listing) reads the version on a raw connection that sets only `busy_timeout`, then configures. A WAL file
  grows `-wal`/`-shm` while open: list a test home only after the `Db` is dropped.
- **ADD COLUMN refusals come in two kinds** (3.55): PK and UNIQUE are refused at prepare on any table. A non-constant
  default, NOT NULL without a default, REFERENCES with a non-NULL default and a STORED generated column are refused
  ONLY when the table has rows. A heal or rung test on an empty table passes all four: put a row in first.
  `table_xinfo.hidden` is 3 for a stored generated column (2 virtual).
- `VACUUM INTO ?1` takes a bound path and writes into an existing 0-byte file. That lets a backup claim its name with
  `create_new` first, so two openers never share a file. It fails with CANTOPEN on a folder.
- Home folders: Rust's `worca_store::db_path(home)` and the `node-probe.mjs` db subcommands take the `.worca-cc` folder
  itself, but Node's `WORCA_HOME` is its PARENT (`worcaHome()` = `<WORCA_HOME>/.worca-cc`). The probes refuse a home not
  named `.worca-cc`.
- SQLite floor (docs/migration.md § 9): rusqlite 0.44.0 bundles 3.55.0; Node 22.19.0's `node:sqlite` is 3.50.4.

## Twin fixtures (`tools/migration/twin-fixtures.mjs`, `crates/worca-shared/src/twin.rs`)
- **The twin id keeps the extension.** `moduleId` turns every `/` and `.` into `-`: `src/core/settings-cascade.mjs` is
  `src-core-settings-cascade-mjs` (a plan naming `…-cascade.cases.json` is wrong). The tool reads `<id>.cases.json` and
  writes `crates/worca-shared/tests/fixtures/<id>.json`. After editing cases: `node tools/migration/twin-fixtures.mjs
  --write <id>`, then `--check` (all modules).
- **Every export needs a case, or the tool throws.** RegExp exports and exports reading the DB or settings.mjs go in
  the cases file as `"outOfReach": { "<export>": "<why>" }` (refused for a non-export or a name that has cases).
- **A twin ported by a crate BUILT ON worca-shared** (worca-settings, core, engines) can't be dispatched from
  `twin_dispatch`. Add its id to `DOWNSTREAM_TWINS` in `twin.rs` (there `check_fixture` checks shape only) and replay
  it in the owning crate with a unit test calling `worca_shared::twin::check_fixture_with(id, &fixture,
  crate::<mod>::twin)`, reading `../worca-shared/tests/fixtures/<id>.json` and asserting a case count. A
  dev-dependency cycle was the option not taken.
- **Compare outcomes as text, not as `serde_json::Value`**: with `preserve_order`, object equality ignores key order.
  Clippy's `cmp_owned` suggests that swap; bind both `to_string()`s first, as `check_fixture` does.
- **A green fixture run does not prove every branch is pinned.**
  - JSON cannot carry -0, NaN or undefined (undefined only as a missing LAST arg; in the middle it is `null`). Pin a
    `Number(x) || 0` or an undefined-vs-null split with a `#[cfg(test)]` row on an engine whose output shows it (NaN
    reads "cost unknown" on Copilot either way; on Claude `fmt` sees it).
  - Add a case whose fallback differs from its input: `runCostKnown('claude', [])` is "all" with or without the
    `[runEngine]` fallback, `'copilot', []` gives "none".
  - A default equal to the value it replaces is an equivalent mutant (`sessionSupport` `verified: null` while every
    `SESSION_SUBAGENTS_VERIFIED` gate is false).
- Testing `twin-fixtures.mjs` in-process: an ES module is imported once per process, so give each edit of a scratch
  module its own scratch root.

## Settings writes (worca-settings, p6t1, 2026-12-19)
- **`Settings::write_lock()` is a `tokio::sync::Mutex`, not reentrant.** `Flags::patch` takes it, so `apply_patch`
  (which holds it) must never call `Flags::patch`: the `flags` `SettingsKey` returns its planned map as a `KeyWrite`,
  and the writer sends the `flags` frame (`Flags::frame()`) itself when `flags` was written.
- **A refusal quoting a path can turn into "has a value Worca can’t use"** (`settings_error_reply` `safe()`, ported
  `INTERNAL_KEY`). tempfile's random suffix (`.tmpAbCd…`) and macOS `TMPDIR` often hold a camelCase word: a row asserting
  the raw `mkdir '<tmp>'` text failed about 1 run in 4. Build the expected text by passing the exact raw message through
  `settings_error_reply`, and pin the wording separately with a fixed path such as `/a/b`.
