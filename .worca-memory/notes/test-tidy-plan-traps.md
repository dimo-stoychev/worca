---
name: test-tidy-plan-traps
description: Planning or reviewing test-suite tidy work: a new suite-guard list key, shared boot conversions, sleep counts, migration shape tests, CLI flag parsers
paths: tools/suite-guard.mjs, test/suite-guard*, test/db-migrate-*.test.mjs, test/helpers/*-boot.mjs, src/cli/*.mjs
updated: 2026-12-21T14:18:26.854Z
author: Denislav Prinov
---

Checked 2026-12-21 at `54aa2362a` (cleanup plan 2 of 4, refine). Each line below was a plan step that read right and was wrong.

**A new key in `test/suite-guard-offenders.json`.**
- The shrink check reads `base.list.<key> ?? []` (`tools/suite-guard.mjs` `checkSuite`). A base ref that has the file but not
  the key then reports every seeded entry as "was added", so the first PR fails. A new key needs "base lacks the key = skip".
- `test/suite-guard.test.mjs` deepEquals the key set (`['about','perTestBoot']`).
- `readRepo` parses only test files that name `app.js` or a booting helper; a check about anything else must parse all files.

**"Stamp version N, migrate, expect the fresh shape" pins no migration rung.** `migrate()` ends in `reconcileSchema` /
`repairSchemaGaps`, which re-add every incremental column and table whatever the stamp (also at the current version).
The rung pins are the checks that DROP a table or column first, then stamp and migrate: keep those when a plan removes
"exact column lists". There are no per-version schema fixtures (only `test/fixtures/upgrade-snapshot/dev-v60.json`).

**Counting sleeps.** A grep for `setTimeout(r, N>=500)` in `test/` is mostly close caps in `after()`
(`Promise.race([srv.close, timer])`, about 125 of 184): they wait only when a close hangs. About 47 are awaited sleeps.

**Converting a file to `useSharedApp`.** It may then boot only through the shared helper, and app.js must load once per
file, so a "behaviour check through `useSharedApp`" cannot be added to a file that still boots per test. Tests that need
load-time state (boot url, `setup` hook, answers to import-time requests, `matchMedia`) cannot share a boot.
`tools/test-each-alone.mjs` refuses a file with a test in a loop or with a computed name.

**`node:util` `parseArgs` is not a drop-in for the CLI's hand parsers.** It refuses a dash-led value (`plugin exec --args`),
swallows `--`, and its error texts differ from the ones `cli-exec-env`, `cli-container-build` and `cli-resume` pin
(resume refusals exit 1; `fail` in `src/cli/worca-cc.mjs` exits 2).

**"Delete the section" in `agents/*.md`:** a `MOCK_ASK_FORM:` line can sit under the heading being deleted
(`worca-cc-promo-writer.md`); `test/promo-agents.test.mjs` and the mock engine need it.
