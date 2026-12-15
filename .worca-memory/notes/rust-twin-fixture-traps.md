---
name: rust-twin-fixture-traps
description: Porting a JS module to a Rust crate as a twin fixture (tools/migration/twin-fixtures.mjs, crates/worca-shared/src/twin.rs): id naming, exports that cannot be re
paths: tools/migration/twin-fixtures.mjs, crates/worca-shared/src/twin.rs, migration/twins/*.cases.json
updated: 2026-12-15T01:03:45.030Z
author: Denislav Prinov
---

Learned on the Rust migration foundation, p5t1 worca-settings (2026-12-15).

- **The twin id keeps the extension.** `moduleId` turns every `/` and `.` into `-`, so `src/core/settings-cascade.mjs`
  is `src-core-settings-cascade-mjs`. A plan that names `src-core-settings-cascade.cases.json` is wrong: the tool looks
  for `<id>.cases.json` and writes `crates/worca-shared/tests/fixtures/<id>.json`.
- **Every export needs a case, or the tool throws.** A RegExp export (`UTIL_RE`) cannot be recorded as JSON. Exports
  that read the DB or settings.mjs cannot be called from a fixture either. A cases file now takes
  `"outOfReach": { "<export>": "<why>" }`. The tool refuses a listed name that is not an export, or that has cases.
- **A twin ported by a crate BUILT ON worca-shared** (worca-settings, and later core and engines) cannot be dispatched
  from `twin_dispatch`, because worca-shared cannot depend on it. Add its id to `DOWNSTREAM_TWINS` in `twin.rs`. There,
  `check_fixture` checks the fixture's shape only, so `tests/twins.rs`, which walks every fixture, stays green. Replay it
  in the owning crate with a unit test that calls
  `worca_shared::twin::check_fixture_with(id, &fixture, crate::<mod>::twin)`. Read the fixture from
  `../worca-shared/tests/fixtures/<id>.json` and assert a case count, so an empty replay cannot pass. The option NOT
  taken was a dev-dependency cycle (worca-shared dev-depending on the crate) plus a registration line in
  `tests/twins.rs`.
- After editing a cases file: `node tools/migration/twin-fixtures.mjs --write <id>`, then `--check` (all modules).
