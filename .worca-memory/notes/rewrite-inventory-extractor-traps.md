---
name: rewrite-inventory-extractor-traps
description: Traps in rewrite/tools/inventory.mjs and its kind extractors (regen, diff, check) that read right and are wrong; read before changing an extractor, a seed or th
paths: rewrite/tools/**, rewrite/inventory/**
updated: 2026-12-19T09:49:21.953Z
author: Denislav Prinov
---

Found while building the extractor (2026-12-19, baseline `1d5a04c63`). Beside [[rewrite-inventory-traps]] and
[[rewrite-baseline-facts]].

**Trees without `.git`.** `diff` regens `git archive` copies, which have no `.git`, so `git ls-files` fails there.
`listTree` (`rewrite/tools/lib/node-tree.mjs`) uses `git ls-files` only when `<tree>/.git` exists and otherwise walks
the disk (skipping the top `node_modules`). Any new extractor must list files through `ctx.files(roots)`, never by
spawning git. In the worktree, intent-to-add files (`A`) are listed too: keep extractor roots off `rewrite/`, `crates/`
and `web/`, or the worktree stops equalling the baseline.

**macOS `git grep` has no `\b`.** A plan's `git grep -E '\bFOO_[A-Z]+'` matches nothing on this Mac, with no error.
Run the patterns in node over `ctx.files`. A name pattern also needs a trailing `\b`, or `env.Path` reads as `P`.

**The CLI and the server leak the caller's env.** Run them in `withTempHome` (`lib/temp-home.mjs`: an allowlist env
plus a temp HOME, USERPROFILE and WORCA_HOME). The harness refuses a Bash line that starts with `env -i …`, so for a
quick probe, write a node script in scratch that calls `withTempHome`.

**Answers in a temp home lack flag-gated keys.** The GET `/api/settings` probe never shows
`requirementsInterviewDefault`, because it is sent only while the `requirements` flag is on. Keys like that are seeds
(`seeds/settings-view.json`). Before you call a key "dead", grep its route for `flagEnabled(`.

**Dialogs built in JS are spelled three ways:** `role="dialog"` in markup, `createElement('dialog')`, and
`setAttribute('role', 'dialog')`. 25 modules use only the third, which a plan's regex missed.

**Kind files carry `"tree": "worktree"`** (regen's default `--label`; `diff` labels each side with its sha). To
compare a fresh regen with the committed files byte for byte, regen with the default label.

**Mutation sweeps.** Run them in a `git clone` of the worktree. Copy `rewrite/tools` and `rewrite/inventory/seeds` over,
and link `node_modules` with node `fs.symlinkSync`. The clone's HEAD is the baseline, so every pinned count holds.
Three mutants are equivalent at the baseline:
- routes' `if (drift) throw`;
- env pattern 3's trailing `\b`;
- db-rungs' comment strip.
