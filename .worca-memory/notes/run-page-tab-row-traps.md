---
name: run-page-tab-row-traps
description: Changing a Details tab (RD_TABS / HD_TABS), its badge or count, how run pages repaint their facts, or a test sending pipelines-changed (History reload)
paths: ui/public/app.js, ui/public/runs/running-detail-tab.css, ui/public/tab-fold.mjs, ui/public/results-view.mjs, ui/public/run-overview.mjs, test/ui-run-overview-page.test.mjs, test/helpers/shared-app-boot.mjs, test/helpers/history-detail-boot.mjs, test/ui-history-reload.test.mjs
updated: 2026-12-21T16:24:52.294Z
author: Denislav Prinov
---

## A new Details tab key
- It joins `RUN_PAGE_PARTS` and `RUN_PAGE_LABEL` (`src/core/ask/prompt.mjs`) and `RUN_PART_LABELS`
  (`src/shared/ask-where.mjs`): the open key rides every chat message and an unknown one is a 400. `RUN_PAGE_LABEL` isn't
  exported and a key without a label is dropped silently: pin through the header (`test/ask-prompt.test.mjs` "every Details
  tab...").
- `test/ui-levels.test.mjs` counts `key:` against `level:` literals up to the first `\n];`, and
  `tools/parity/crawl-routes.mjs` stops at the first `];`: one `key:`, one `level:` and no `];` per entry.
- Every live `RD_TABS` entry has an `icon`. A saved-page builder is reachable in jsdom only through `window.__np`. Exact
  tab-list pins stay green only while `visible` needs real data.

## The tab engine (`initDetailTabs`, `ensureRdTabs`)
- `ensureRdTabs` deletes `screen.dataset.wantTab` at the first build, applied or not, so a deep link to a tab a later frame
  reveals is lost; it keeps the open tab only through `wantTab`, and not in mode `none`. A rebuild closes More, empties bar
  and sections (focus drops to `<body>`). `relayout` keeps focus on a tab, on More, or on the open tab when More goes.
- Badges are drawn by `initDetailTabs` (once) and `rdPaintTabBadges` (every frame, live only; not after the `rdLoadData`
  rebuild, so a class set only there is lost). More shows badge text as `hint`, never classes. Live `qa` badge is
  `() => null`; `questionCount(pq)` counts.
- `foldTabs` folds from the right: a "focused tab folds on rebuild" row needs a tab that leaves the bar (Diff, `workMode:
  'none'`).
- CSS: `.row-btn` is `width:100%` (with `margin:0 -8px` add `width:calc(100% + 16px)`); `.rov-count` wraps only with
  `flex:0 1 auto`; `.rd-tab.active .rd-tab-badge` (0,3,0) beats `.rd-tab-badge.<x>`; amber text on `--amber-bg` is
  `--amber-ink-strong` (`verify:theme`).

## State frames and the memory ledger (harness side: [[memory-code-contract-traps]])
- No `state` frame follows the run-end or error-pause memory sync before `done`, and those syncs and the resume one all
  write `executionId: null`: key a row by the ledger index.
- Agent text in a per-frame client path must be total: a ledger name holding a lone surrogate makes
  `encodeURIComponent` throw in `memoryRoute`, and the page stops repainting.

## Saved-page facts
- `lastAction` never says who stopped (only `pause`); saved state has no `pendingQuestion` (`hdLiveRun`); History rows lack
  `watch` (`prStatusCache` is page-only); `data.awayAnswers` is in the payload.
- `data.state.status` goes stale while the head doesn't. A saved-page card reads as `paintHdCards` does:
  `hdPipelineRun(record)` when it has rows, status `hdShownStatus(tabRun, record.status || st.status)`, question
  `hdLiveRun`. Only `pipelines-changed` → `refreshHdFromRow` → `paintHdGlance` repaints cards.

## Repaint paths
- Level change needs a dispatched `worca:level` (setting `dataset.level` repaints nothing). The 20 s PR poll runs only while
  checks pend (never in jsdom): use `pipelines-changed` / `pr-watch-changed`. Saved frames reach `paintHdLive` only.
- The head paints 2-3x per non-log frame of ANY run: fetches (`featureHomeFor`) need an in-flight mark, and `custom` needs
  skip on an unchanged signature.
- **Never drop a shared cache entry to force a re-read; mark it stale** (`refreshRdPrStatus` keeps `{...last, at:0}`;
  deleting flipped rows and double-POSTed `/api/pr/resolve`). An unreadable-gh answer can still drop facts (second resolve
  is 409 `BUSY`).
- `runStepLabel().name` is `Running` when paused; `paintRunHead`'s `screen` is the glance; `resumeRunFromCard` ignores
  non-`paused` (parked includes `pausing`, `interrupted`); `BAR_STATES` lacks `failed`; `openChat({threadId})` drops
  non-`ask_<8hex>`; `auditStray`'s allow list lacks `.link-btn`.

## Test rigs
- `ui-running-detail` shares ONE app and `routeRunDetail` bounces a link to an unknown run: "a link before the hello" needs
  `bootApp()` + `ctx.go(link)` + `helloRun()` (`test/helpers/run-page-boot.mjs`). A row needing projects with store keys arms
  `/api/projects`, sends `projects-changed`, restores after.
- The live page reads saved detail from the glance only for a TERMINAL run: use a finished run with no History row.
- `test/ui-git-hide-set.test.mjs` drives the git-off run pages (closed Diff and Actions, the More list, a deep link before the
  hello) in the app; it no longer counts `needsGit` lines (2026-12-21).
- Two `ensureRdTabs` guards survive happy paths (kill in `ui-run-tabs-more`): `tabs.cells.has(open)` (Memory open on a
  finished run, then a `memory: null` done frame) and `!(tabs && tabs.cells.has(want))` (Simple, `.../details/logs`,
  `worca:level` to Advanced, a rebuilding frame).
- Check `activeElement` after `focus()`: nodes under `[hidden]` refuse focus; the run card parked at screen level refuses
  only in Chrome (no jsdom pin); jsdom does drop focus on a moved node. Click helpers send a plain `Event`: assert
  `getAttribute('href')`. Equivalent: `qa`'s `attn: () => true`, `isConnected` on More.
- One orchestrator row by name: `WORCA_GIT=1` (else mock runs pause), scratch HOME/USERPROFILE/WORCA_HOME,
  `test/helpers/no-real-claude` first on PATH, `node --test --test-name-pattern=...`.

## History reload window (`pipelines-changed` on the Runs page)
Since cleanup plan 1 (2026-12-21), `pipelines-changed` on the Runs page reloads History at once and then opens a 400 ms
window (`historyChanged` / `openHistoryReloadWindow` in `ui/public/app.js`, delay hook `historyReloadDelayMs`): changes
inside the window only mark a reload owed, done once when it ends.
- **Test helpers hide the window on purpose.** `useSharedApp`'s `recv()` (`test/helpers/shared-app-boot.mjs`) and
  `deliverRows()` (`test/helpers/history-detail-boot.mjs`) call `window.__np.resetHistoryReload()` before each list
  change, so a test frame stands for a change AFTER the window (six rows in five files send a second change within
  400 ms and expect an immediate reload). `fresh()` resets too. A test OF the window must send on the raw socket:
  `app.wsBox.ws.dispatch('message', { data: JSON.stringify({ type: 'pipelines-changed' }) })`.
- **A loaded Archived feed masks `historyFresh` guards.** `savedRunStanding` answers 'unknown' whenever the feed is
  non-null but stale, so a row about "a stale History answer decides nothing" stays green with the guard deleted if any
  earlier row in the shared app loaded the feed. Run such rows BEFORE any row picks Archived (the feed must be null: the
  check then asks for the feed, and its fresh answer lets the mutant decide). `ui-runs-view`, `ui-runs-states` and
  `ui-chat-open-run` pin none of the reload guards; `test/ui-history-reload.test.mjs` does.
- **Counting Archived reads on a return to Runs:** a null feed is asked by the list paint without an in-flight check
  (app.js `if (archivedView && state.historyArchived === null) loadHistoryArchived();`), and `loadHistoryArchived`
  queues one more read when one is out, so a return reads it 1 or 2 times: assert `> 0` against a hop-alone control of 0.
