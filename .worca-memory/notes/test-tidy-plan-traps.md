---
name: test-tidy-plan-traps
description: Planning or reviewing test-suite tidy work: a new suite-guard list key, shared boot conversions, sleep counts, migration shape tests, CLI flag parsers, turning
paths: tools/suite-guard.mjs, test/suite-guard*, test/db-migrate-*.test.mjs, test/helpers/db-shape.mjs, test/helpers/*-boot.mjs, test/helpers/wait.mjs, src/cli/*.mjs, tools/verify-*-cdp.mjs, tools/extension-css.mjs, test/planted-links.test.mjs
updated: 2026-12-21T21:28:26.837Z
author: Denislav Prinov
---

Checked 2026-12-21 at `54aa2362a` (cleanup plan 2 of 4, refine). Each line below was a plan step that read right and was wrong.

**A new key in `test/suite-guard-offenders.json`.**
- The shrink check reads `base.list.<key> ?? []` (`tools/suite-guard.mjs` `checkSuite`). A base ref that has the file but not
  the key then reports every seeded entry as "was added", so the first PR fails. A new key needs "base lacks the key = skip".
- `test/suite-guard.test.mjs` deepEquals the key set.
- `seams` must EQUAL the count: a task that deletes or adds a `_testing` member, an `_…` export or a `…ForTest(s)` export turns
  the guard red until the number is set to what it prints. Two branches lowering it alike merge clean to a wrong number.

**"Stamp version N, migrate, expect the fresh shape" pins no migration rung.** `migrate()` ends in `reconcileSchema` /
`repairSchemaGaps`, which re-add every incremental column and table whatever the stamp (also at the current version).
The rung pins are the checks that DROP a table or column first, then stamp and migrate: keep those when a plan removes
"exact column lists". There are no per-version schema fixtures (only `test/fixtures/upgrade-snapshot/dev-v60.json`).
- Drop-first cases compare with `FRESH` (`test/helpers/db-shape.mjs`); a new rung edits no old migration test (the team note's
  "`ask-db-schema` pins the exact `ask_threads` columns" is stale). `FRESH` is blind to a column missing from the `CREATE TABLE`.

**`node tools/test.mjs` with an empty file list runs the FULL suite.** A script that picks files by pattern must refuse `[]`.

**Counting and replacing sleeps.** A grep for `setTimeout(r, N>=500)` in `test/` is mostly close caps in `after()`: they wait
only when a close hangs. It misses waits written with a constant (`BUTTON_DONE_MS + 20`).
- A fixed sleep was also an upper bound. `waitFor`'s 10 s default drops it, and a break that makes the product slower stays
  green: pass a `timeout` just over the product's own limit.
- Before moving a wait onto mocked timers, shorten it in a scratch copy: if still green it guarded nothing; delete it. A wait
  for a `withButton` "Saved" state is one (`ui/public/feedback.mjs`: a press while done proceeds, only `busy` refuses).
- A scan for `await`ed sleeps also hits child-program and fixture TEXT (`cli-control`, `stream-handle-gc`, `cdp-lib`, …):
  those are not the test's own wait.

**Converting a file to `useSharedApp`.** app.js then loads once per file, so a behaviour check through it cannot join a file
that still boots per test. Load-time state (`url`, `html`, `setup`, `matchMedia`, `innerWidth`, answers to import-time
requests) goes to a sibling `<name>-<what>.test.mjs` and the original leaves `perTestBoot` (the conversions test counts a
sibling only then; the guard refuses a listed file with fewer than 2 booting tests).
- `tools/test-each-alone.mjs` refuses a file with a test in a loop or with a computed name.
- **The app keeps for its life:** the first non-empty `/api/agents` list, the first guardrails pick, the Team policy page's tab,
  Preset and target choices on New run. Reset them in the test's own `boot()` or use one answer for the whole file.
- `beforeEach`'s `fresh()` runs BEFORE the test's `boot()`, on the last test's answers, and removes an open `.wfv-menu` the menu
  module still thinks is open: the next click only "closes" it. A test closes its own menu.
- A `boot()` with a second `fresh()` and `app.go` (it routes twice) can be slower than the old per-test boot (New run: 7 s
  against 5.5 s). Set `app.window.location.hash` and time old and new back to back.

**`node:util` `parseArgs` is not a drop-in for the CLI's hand parsers.** It refuses a dash-led value (`plugin exec --args`),
swallows `--`, and its error texts differ from the ones `cli-exec-env`, `cli-container-build` and `cli-resume` pin
(resume refusals exit 1; `fail` in `src/cli/worca-cc.mjs` exits 2).

**"No file reads it off `window.__np`" cannot be judged by a grep for `__np.name`.** Tests read through a variable
(`const np = window.__np`, a boot helper's `np`), and CDP proofs and the parity tools read inside page-script strings
(`'window.__np.getRun'`). A literal scan called 32 live names dead. app.js sets `__np` in about 13 places.

**Second-cycle finds.**
- `migrate()` runs `SCHEMA_V1`..`V11` unguarded: a complete database stamped below 11 throws. A test that lists "each rung"
  from `db.mjs` text is itself a source-text reader.
- `test/planted-links.test.mjs` `PLAIN_WRITES` deepEquals exact per-file counts of plain `writeFile` lines: deleting a
  function that holds one needs its entry edited.
- Comment text is read by code: `tools/extension-css.mjs` cuts the extension sheet on CSS heading comments,
  `tools/split-by-feature/feature-map.json` matches headings, about 26 tests slice on comments. A comment pass must
  `git grep -F` each comment's text in test/ and tools/ first.
- `tools/split-real-e2e.mjs` and `tools/split-by-feature/equivalence.mjs` drive trees from before the split: they must
  keep names those trees have (`flagsDemo`), whatever this tree removes.
- `ui/server.mjs` loads once per process: a proof "switches home" with `db.closeDb()` + `WORCA_HOME`, never a re-import.
  A new non-theme group in ci.yml's `cdp` matrix also runs the Parity step and its fixed-name upload.
- `cmdResume` reads 11 flags by `includes`/`indexOf` and ignores unknown ones: a shared parser must list all of them.

**"Delete the section" in `agents/*.md`:** a `MOCK_ASK_FORM:` line can sit under the heading being deleted
(`worca-cc-promo-writer.md`); `test/promo-agents.test.mjs` and the mock engine need it.

**Turning a source-text pin into an app test: fixtures that read right and paint nothing new** (2026-12-21).
- Team metrics and policy answers are cached in the app. A second `/api/team-metrics/scopes` or `/api/policy/scopes` answer
  reaches the project page only after a `team-metrics-changed` / `team-policy-changed` frame; a route away and back repaints the old one.
- `bootApp` (`test/helpers/onboarding-app-boot.mjs`) answers every call with status 200. A path that waits for a 202 (the setup
  guide's Apply) needs `window.fetch` and `globalThis.fetch` wrapped after the boot.
- The Workflows Library knows a built-in by its reserved id (`RESERVED_WORKFLOW_IDS`, `ui/public/graph/composer.mjs`), not by
  `origin`, and adds domain folders only when the built-ins span two domains. With one, a "folders on the way" mutant survives.
- "Is this selector on the page" for a list of selectors: paint each state, ask the app for its list there
  (`window.__np.gsHops`), and assert at the end that none was never shown (`test/ui-guide-hops.test.mjs`). A selector the app does not
  OFFER in any walked state is not checked: mutate one per branch.
- Never `assert.equal` two DOM nodes: the red prints the whole jsdom tree. Compare a dataset value.
- A saved run's PR row shows **Fix conflicts** only when `/api/pr/checks` answers with `watch: { watching: false, status: 'idle' }`,
  the detail has no `baseCheck`, and `deliverRows(ctx, [row])` ran before the page opened (the shared app keeps the old row).
- A group row reaches the Runs list only after a `run-groups-changed` frame sent BEFORE the route to `#runs`.
- A mostly pure file that needs one app test: `useSharedApp({ before, beforeEach: () => {}, after }, …)`, and the test routes
  itself. The real `beforeEach` resets the app before each of the pure tests too (about 28 ms each).
- "Scan app.js for X" that must stay a scan: walk `ui/public` and count over all files (exactly one dynamic import, at most 7
  native dialogs). It survives a move out of app.js and is not a `sourceText` reader.
- `app.go(hash)` routes TWICE: a row that counts reads on re-entry sees double.
- A file that gains `useSharedApp` and has its own JSDOMs must use `useDomRelease(after)`: `afterEach` reds
  `shared-app-boot-conversions` "boots the app through useSharedApp only", which a scoped run of the file never shows.
- A reset loop `for (let x; (x = $('.remove')); ) x.click()` FREEZES the file when the remove breaks (node's timeout cannot stop a
  synchronous loop), so the mutant reads as a hang, not a red. Bound it and assert it ended.
