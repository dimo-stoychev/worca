---
name: shared-app-state-outlives-fresh
description: Moving a ui-*.test.mjs onto useSharedApp, or a shared-app row that is red alone or only after another row: what app.js keeps across fresh() and how to put it ba
paths: test/ui-*.test.mjs, test/helpers/shared-app-boot.mjs
updated: 2026-12-21T18:30:30.710Z
author: Denislav Prinov
---

`fresh()` (`test/helpers/shared-app-boot.mjs`) clears storage, the hash, frames and the fetch handler. It does not clear what
app.js holds in memory. Found on the Settings, Models, onboarding, Runs and run page files (2026-12-21); each cost a red row.

**What stays, and the way back through the page itself:**
- **Harness list** (`/api/engines`): the Models page keeps the answer 60 s, so a second row reads the first row's list. Move
  `Date.now` ahead per boot. The Jobs tab reads it on every visit: a visit to `#models/jobs` sets or clears the broker locks.
- **Models providers**: only a refused `/api/providers` on a Models visit clears them.
- **Settings cards** keep an unsaved edit across routes (`paintUnlessEdited`): press the card's own Reset / Use defaults with a
  POST that answers.
- **Found apps** (`/api/actions/launchers`): cached from the first OK answer. Refuse it (503) by default and answer it only in
  the row that needs it.
- **Version status** (About): read again on window `focus`. The static fallback shows only on a card never painted.
- **Onboarding status**: read again 250 ms after an `onboarding-changed` frame. Wait for the GET, not a number of ticks.
- **Interface mode**: a refused switch falls back to the last CONFIRMED level, the `uiLevel` of GET `/api/settings` read after a
  `settings-changed` frame. Setting `data-level` or storage alone is not enough.
- **Jobs › Show all** has no `aria-expanded`: fold it when its text reads "Show less".
- **Runs and run pages** remember per run id (a finished row that lingers, a row marked read, a finish notice, the start time)
  and per project (its Away mode, why a click was refused): give every page its OWN run id, pipeline id and project path. An id
  read before `boot()` belongs to the page before, so build fixtures after it (a function, not a const).
- **The Runs shell** keeps `#runs-shell` `dataset.layout`: a test that sets a narrow layout puts it back.

**Once per page load, no way back** (these rows need their own boot): the welcome, the setup assistant, the role-defaults
notice, and `/api/whoami` (read once at boot).

**Rows that need a page just loaded:** put them all in ONE `test()` of a `-first-load` / `-deep-link` sibling. The suite guard
counts booting `test()` calls, two or more offend; left in the original they keep it on the `perTestBoot` list.

**A local `function bootDetail()`** (or `bootApp`, `bootChat`, `bootGitApp`) in a converted file reds
`test/shared-app-boot-conversions.test.mjs`, which goes by the name; a scoped run of the file never shows it. Use another name.

**Checks a conversion drops with everything green** (six in 29 converted files, found only by breaking app.js; test and assert
counts had stayed level):
- a key read at import (`worca-cc.lingerRuns`): put it in the sibling's `local` seed;
- "asked before the first answer" (`openRunsSelected` before History answered): call it in the file's own `before()` with no
  `await` first. app.js is loaded by then and nothing has been answered. Record the outcome there, assert it in the test;
- a first answer without a list (`engines: null`), or a config the page keeps (`/api/naming/config`): only a first-load
  sibling can show it. A hand-built module in its place no longer tests app.js's wiring;
- a control the row before left on the expected value: load the page on the default answer first and assert that value.
  Writing `select.value` in the test reads as an unsaved edit, and the card then refuses to repaint;
- a wrong first paint that a second one covers: `app.go()` routes twice (its own event, then jsdom's). Set
  `app.window.location.hash` alone.

**Checks:** `node tools/test-each-alone.mjs FILE` finds a row that leans on an earlier one; the whole-file run finds a leak the
other way. Run both. Then break the product in a scratch copy and run the old and the new file on it: a vacuous boot (an
answer the page never asks for again) stays green in the new one only.
