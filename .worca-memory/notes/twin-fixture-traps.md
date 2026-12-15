---
name: twin-fixture-traps
description: Read before porting a src/shared twin to crates/worca-shared (fixtures via tools/migration/twin-fixtures.mjs): what the JSON fixtures cannot reach, and the comp
paths: crates/worca-shared/**, tools/migration/twin-fixtures.mjs, migration/twins/**
updated: 2026-12-15T00:06:18.104Z
author: Denislav Prinov
---
Found while building the twin mechanism on 2026-12-15 (p3t1: engine-switch and no-project).

**A green fixture run does not prove every branch is pinned.** A mutation sweep of the first twin left 3 of 14 Rust
mutants green. The causes:
- **JSON cannot carry -0, NaN or undefined.** `JSON.stringify(-0)` is `"0"`. A cases-file arg cannot be NaN. A missing
  arg is undefined only at the END of `args`; in the middle it has to be `null`. So a `Number(x) || 0` normalisation, or
  any undefined-vs-null split in the middle of the arguments, is unreachable through fixtures. Pin it with a Rust
  `#[cfg(test)]` row on the engine whose output shows it. NaN on Copilot reads "cost unknown" either way; on Claude
  `fmt` sees it.
- **A fallback that agrees with its input on the case you wrote.** `runCostKnown('claude', [])` gives "all" both
  through the `[runEngine]` fallback and without it. Add a case whose fallback differs (`'copilot', []` gives "none").
- **A default equal to the value it replaces is an equivalent mutant.** `sessionSupport`'s `verified: null` arm
  matches the default while every `SESSION_SUBAGENTS_VERIFIED` gate is false. It becomes testable once a gate opens.

**Compare outcomes as text, not as `serde_json::Value`.** With `preserve_order`, `Value` equality is
order-insensitive for objects (IndexMap equality). A twin that gives `{shared, subagents}` in place of JS's
`{subagents, shared}` would pass. Clippy's `cmp_owned` suggests exactly that swap for `a.to_string() != b.to_string()`.
Bind the strings first (`let (got, expected) = (got.to_string(), expected.to_string())`). `check_fixture` in
`src/twin.rs` does this.

**Testing `twin-fixtures.mjs` in-process:** an ES module is imported once per process. Editing the same scratch
module twice and calling `checkTwins` again sees the first version. Give each edit its own scratch root.

**Sweep recipe:** use a tar copy of the worktree under the run's `.scratch`, with `CARGO_TARGET_DIR=<scratch>/target`
(the first build takes about 1 min, then ~5 s per mutant). Keep the mutants as `[file, from, to]`. Anchors must match
the text AFTER `cargo fmt`, which re-wraps long rows (the `ENGINES` table is kept on one row per engine with
`#[rustfmt::skip]`).
