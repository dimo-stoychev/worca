---
name: rust-node-json-parity-traps
description: Read before any Rust crate reads or rewrites a JSON file Node also writes, or compares paths or keys with Node byte for byte.
paths: crates/**
updated: 2026-12-15T02:04:03.971Z
author: Denislav Prinov
---

Found on the migration foundation (worca-store, 2026-12-15), each one by a parity test against `node tools/migration/node-probe.mjs`:

- **serde_json's default float parser is not correctly rounded.** `123456789012345680000` read back one ulp off, so
  Rust wrote `...670000` where Node writes `...680000`. Any crate that parses Node-written JSON and writes it back needs
  `serde_json = { workspace = true, features = ["float_roundtrip"] }` in its own manifest (the workspace entry has only
  `preserve_order`). Integers past 2^53 must print as the double JS reads (`worca_store::js_number(n.as_f64())`).
- **`preserve_order` is not JS key order.** JS puts array-index keys (`"0"` .. `"4294967294"`, canonical text) first,
  in numeric order, then the rest in insertion order. Write JSON with `worca_store::to_js_json_pretty`, never
  `serde_json::to_string_pretty`. That one also gets `1e21` (JS: `1e+21`), `-0` (JS: `0`) and `1.0` (JS: `1`) wrong.
- **`Map::remove` under `preserve_order` is `swap_remove`**: it moves the LAST key into the hole, so a JS
  `delete o.k` or `{ ...rest }` port silently reorders keys, and golden tests that compare JSON TEXT go red one field
  off (worca-engines codex normalizer, 2026-12-15). Use `shift_remove`. `insert` on an existing key keeps its slot,
  as a JS spread does; a JS `k: undefined` override is `shift_remove`, not `Null`.
- **Node's `realpathSync` (the JS one) keeps the spelled case.** On APFS and NTFS, `std::fs::canonicalize` returns the
  on-disk case, so a key hashed from it differs from Node's. Use `worca_store::js_realpath`. Only a fixture spelled in
  another case (`tmp.join("my app")` for `My App`) catches it; symlink fixtures do not.
- **`gitAvailable()` is false in a fresh Node process until something awaits `gitState()`.** A probe that calls
  `projectKey` without it gets the no-git fallback, not the repository root.
