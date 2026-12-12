---
name: schedule-editor-roundtrip-traps
description: Editing, reviewing or opening the New schedule dialog or schedule sheet (incl. from Memory/New run/Chat): stored rules, defaults, guards, jsdom rows
paths: ui/public/scheduled-runs/schedule-dialog*.mjs, ui/public/schedule-sheet.mjs, ui/public/schedules-view.mjs, ui/public/app.js, test/ui-schedule*.test.mjs
updated: 2026-12-12T20:59:10.279Z
author: Denislav Prinov
---

## Round trip and refusals
- **A no-op Edit > Save must send the stored rule.** Probe: `openScheduleDialog({ mode: 'edit', initial: { rule,
  overlap:'queue', maxFailures:5, ifMissed:'skip', graceMin:30 }, submit })`, press `.sx-ns-ok`, `deepEqual(sent.repeat.rule,
  normalizeRule(rule).rule)` over weekly interval 2, monthly 7th, times list, step with range, monthly last + count, until, tz.
- Trap: a step range reading `00:00`/`23:59` as "no range" reseeds the OTHER end with `09:00`/`18:00`; seed each end from the
  stored step whenever `between` (`storedRange`, pinned in `ui-schedule-dialog-subdaily` "edit: a stored range that starts at
  00:00 or ends at 23:59…").
- **Before porting a sheet path, list every `problem =` / disabled-Save branch and give each a row** (untested refusals drop
  silently: "This schedule has no future run." was lost, and Edit with a past Ends date ends the series; now `NO_FUTURE_RUN`,
  two rows in the `ui-schedule-dialog` refusal table). A raw `PATCH /api/schedules/:id` still has no such refusal (Chat edit
  and CLI refuse on their own).
- **"Has a future run" for an edited series needs `firedCount: runsCount`** (`previewOccurrences` defaults it to 0,
  `materializeNext` passes `s.runsCount`), else "Ends after 10 runs" passes on a series that ran 12 times; same for any
  client or Chat check (page: `schedule-model.mjs` "Runs so far"; new schedules 0). Dialog: `editSeries` seeds
  `initial.runsCount`, `firedCount` in edit mode feeds `hasFutureRun`/`firstStarts`. Kill row at the boundary (`runsCount: 12`,
  after 12 refuses, after 20 submits). A fire while the dialog is open is benign (`end.count` is the series total): no TOCTOU
  to chase. The Chat edit (`schedule-spec.mjs:262`) still has the gap.
- Unpinned: time-zone Change, `maxFailures` range guard, sync `pick !== ''` arm; dialog only: Cancel/Close while submitting,
  `afterPolicy: 'any'` reopened in `when` mode, stored `until` on Edit.

## Opening from a page other than Schedules
- **Never pass `schedulesView.defaults`** (the client constant `run/360/3` until `load()`, and stale after: neither a Settings
  Save nor `settings-changed` refreshes it); the dialog always POSTs `ifMissed`/`graceMin`/`maxFailures`, so it STORES them.
  Use `newScheduleDefaults()` (app.js): read `GET /api/settings` `.schedule` on every open, built-in fallback, no `loaded`
  short-cut. Pin with NON-built-in values (`skip`, 30, 5; the harnesses' default settings body has no `schedule`): visit
  `#schedules` first, change the answered defaults, schedule.
- An example `pick(now, tz, defaults)` filling those keys leaves the `defaults` option a fallback: pin the `initial: null` path
  (`#new/schedule`) too.
- **Every await before the dialog opens needs a seq** (`scheduleForNewSeq`, `newScheduleSeq`): a second press's dialog gets its
  focus stolen by the first's tail. Pin with `box.settingsHeld` (`ui-schedule-dialog-app`), two clicks,
  `dialog().contains(activeElement)`.
- After the await re-check the shown view (`currentShownView !== 'new'`): `test/ui-sync-row.test.mjs` boots with no hash
  (= `chat`) and clicks the hidden `#start-menu-schedule` (boot on `#new`). Before adding a view guard, `git grep -l
  "start-menu-schedule\|new-sched-change" -- test` and run all.
- Only window for "preset target went away": `withWorkspaces()` (Advanced only; set `documentElement.dataset.level` after
  `go()`): hold `/api/workspaces`, send `projects-changed` without the host, release: no dialog on another project.
- `showView` closes the dialog only on a TOP-LEVEL view change: a sub-route leaves it over another page, opener destroyed, no
  focus trap.
- `#confirm-modal` survives a route change (`showView` closes only the sheet and start menu): a hand-off that awaits it and then
  opens the sheet re-checks `visit === newFormVisit && currentShownView === 'new'` (`applyCardSettings`).

## jsdom rows
- "Focus returns to the opener only while shown": hiding the opener with `hidden` stays green without the guard (jsdom won't
  focus it anyway): put it in a parent with the `hidden` CLASS, assert `activeElement !== opener` (`schedule-dialog.mjs`
  `finish`; its `isConnected` half is equivalent).
- **Edit/Change seeding rows need NON-default values** (fixtures equal the page defaults, so a broken seed resets stored run
  rules): `overlap: 'queue', maxFailures: 5, ifMissed: 'skip', graceMin: 30`, `runAt` not 02:00; assert PATCH body values.
  The `pipelines-changed` timer's INNER `currentView()` check runs only for leaving within 1 s.
- **The dialog outlives a per-test `?b=` boot** (only app.js is cache-busted): a dialog left open resolves `null` in the old app
  and writes the next test's `location`. Close it at the end of each row; on `#new/schedule` wait for `#schedule-dialog` (lists
  must answer); a "never over another page" row holds `/api/workflows`.
- A preset `target` is unpinned when it is the rig's only project: put another first + `worca-cc.lastProject`, assert
  `#sx-ns-project`.
- **`ui-schedule-dialog-app` reads `/api/projects` and `/api/workspaces` ONCE** (`useSharedApp` boot; `fresh()` reloads
  neither). A row needing other targets (a Folder project `vcs: 'none'`, a workspace `vcs: [...]`) sets the rig list, sends
  `app.recv({ type: 'projects-changed' })` AND `{ type: 'workspaces-changed' }`, settles, and puts both lists back at its end;
  else the select still lists the file's projects plus an EARLIER row's workspace (fix-schedules-review-findings, 2026-12-12).
- **Quick picks differ by zone only in their SET** (labels are fixed words): on a Sunday Tomorrow and Monday are one instant
  (Monday drops). A zone-change redraw row needs a clock that crosses a weekday: `2026-12-13T00:30Z` is Sunday in Sofia (3 picks),
  Saturday in New York (4); a row with 4 picks in both zones leaves the redraw unpinned.
- **Clock red:** `test/ui-schedules-page.test.mjs` "the calendar: open, arrow keys..." fails ~22:20 to midnight LOCAL (its
  `ticket()` is due +100 min, so it falls tomorrow); red on the checkpoint too. A mutation sweep over that file must ignore that
  row by name, or every mutant reads as killed.
