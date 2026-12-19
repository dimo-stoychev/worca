---
name: rewrite-inventory-extractor-traps
description: Traps in rewrite/tools/inventory.mjs, its kind extractors and the ownership files (regen, diff, check, shares, plan-map.json, shared-homes.json) that read right
paths: rewrite/tools/**, rewrite/inventory/**
updated: 2026-12-19T10:53:24.281Z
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

**Ownership files are generated from each other, and `check` compares all of them.** `check` regens kinds/ and also
re-renders `shares/<plan>.json` and `SHARES.md` from the committed map and kinds, comparing byte for byte.
- After changing a seed, an extractor, a `plan-map.json` rule or a `shared-homes.json` row, run
  `node rewrite/tools/inventory.mjs regen`, then `shares`, then `check`, in that order (`shares` reads the committed
  kinds/). Skipping `shares` shows up only as `regenerated differs: shares/<plan>.json` / `SHARES.md`.
- An item found only in a hub file (`ui/server.mjs`, `ui/public/app.js`, `src/cli/worca-cc.mjs`) that sits in no route
  call, job function or `cmd<Name>` (boot code) is "Foundation by hub default". That list is part of SHARES.md, so
  give such an item a kind rule (the 18 boot jobs have exact `jobs` rules). `inventory.mjs owner <kind> <id>` prints the
  owner and the deciding rule.
- `loadSeeds` reads only seeds named after a kind or a helper seed. Any other file in `seeds/` (p8t1's
  `git-only-routes.json`) is ignored.

**Mutation sweeps.** Run them in a `git clone` of the worktree, with ALL of `rewrite/` copied over (none of it is in
the clone's HEAD: `check` needs `BASELINE`, `plans.json` and kinds/). Link `node_modules` with node `fs.symlinkSync`.
The clone's HEAD is the baseline, so every pinned count holds.
- A spawned `node --test` prints the spec reporter (`✖ <name>`, `ℹ fail N`), not TAP `not ok`. Parse those lines.
- A vote fixture whose winner is also the last vote cast (or a tie broken to the earlier plan) hides a "take the last
  vote" mutant. Add a 2-to-1 vote against the earlier plan.

Equivalent mutants at the baseline:
- routes' `if (drift) throw`;
- env pattern 3's trailing `\b`;
- db-rungs' comment strip;
- `generatedDiffers`'s `!expected.has(n)` (an extra file's text never equals `undefined`).
