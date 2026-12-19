---
name: page-unit-shadow-gate-traps
description: Running `tools/migration/slice-gate.mjs --page <unit> --to shadow` for a React page unit, and the pins a page's Vitest files trip that its scoped runs never sho
paths: tools/migration/slice-gate.mjs, migration/owners.json, migration/test-maps/*.json, web/src/pages/**
updated: 2026-12-19T06:14:21.160Z
author: Denislav Prinov
---
Found on unit `insights` (p5t1, 2026-12-15). Each cost a gate cycle.

**The gate prints nothing until it ends, and its crawls outlast the Bash limit.** `parity-crawl` runs one
`npm run parity -- crawl` per owners `routes` entry, sequentially, ~40-50 min each (A1, A2 control, B; 4 workers).
Five routes never finish inside the 1 h background limit and a kill loses every result.
- Drive `pageGate({ root, unit, to: 'shadow', run, env })` (exported) from a node script with a logging `run` wrapper
  (sync, like `spawnRun`): log each child's status as it ends, stub the `parity crawl` calls, then run the crawls
  afterwards, in parallel, each with its OWN `TMPDIR` (crawl worker roots are fixed names `worca-parity-crawl-<k>` under
  `os.tmpdir()`). Start it with node `spawn(..., { detached: true })` + `unref()` so no Bash timeout kills it.
- Run it in a scratch copy (`tar` the worktree), never the worktree: it needs `state: "shadow"` (which reds
  `test/migration-owners.test.mjs:135` without a real `shadowSince`), `web/src/boot.tsx` calling `installWorcaWeb(PAGES)`
  (not on the branch yet), and `npm run build:web`. `tools/verify-theme-cdp.mjs` (the `proofs` check) needs a `.git`
  (`git rev-parse --git-common-dir`): `git init` + one commit in the copy.

**Pins a page's own Vitest/scoped runs never show** (slice-gate `legacy-tests` runs PAGE_PINS over `web/src`):
- `vitest list --json` writes a test name holding `"` as `\"`, so a test-map target naming it never matches
  (`vitest-targets`: "no such vitest test"). Keep `"` out of Vitest test names.
- `test/ui-ship-words.test.mjs` scans every string literal in `web/src`, test fixtures included ("open a pull request").
- `test/ui-design-language.test.mjs` "no typed uppercase kicker" scans `web/src` too: a fixture `'HTTP 502'` or `'DOWN'` fails.
- Run `node tools/test.mjs test/ui-ship-words.test.mjs test/ui-design-language.test.mjs` after writing page tests.

**Gate checks that cannot pass yet for ANY unit** (2026-12-15): `parity run --page` (`tools/parity/compare.mjs`
`structural` still expects every shot and flow), and a page whose owners `screens` is not in `tools/parity/flows.mjs`
`PAGES` throws "is not a parity screen". React pages render their `[data-howto-slot]` after app.js's `fillSlots()`, so
the How it works button is missing on every React page (a 68/192 px visual diff at the top right).

**Vitest over a ported legacy controller:** a module whose `freshState()` reads `localStorage` must be reset AFTER
`localStorage.clear()`, and after `vi.useFakeTimers({ toFake: ['Date'] })` when it captures `Date.now()`.
`useFrame(match, fn)`'s function match receives the frame TYPE string, not the message.
