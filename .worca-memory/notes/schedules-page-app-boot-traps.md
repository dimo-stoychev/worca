---
name: schedules-page-app-boot-traps
description: Writing or porting a jsdom test or CDP proof of the Schedules page (#schedules, schedules-view.mjs, pageModel): boot, fixture and seed traps
paths: test/schedules-view*.test.mjs, test/ui-schedules*.test.mjs, test/ui-*.test.mjs, test/schedule-model.test.mjs, ui/public/schedules-view.mjs, ui/public/scheduled-runs/*.mjs, tools/verify-schedules*-cdp.mjs
updated: 2026-12-12T20:13:43.582Z
author: Denislav Prinov
---

## App boot
- **Add `'DOMParser'` to the boot's global list** (`svgIcon` needs it): else the paint throws inside `void load()`, nothing is
  drawn, and the `ReferenceError` is reported under a NEIGHBOURING test.
- **A series fixture's `rule` needs `anchor: 'YYYY-MM-DD'` and `end`** (`{ freq: 'daily', interval: 1, time: '02:00', tz,
  anchor: '2026-01-01', end: { type: 'never' } }`): else `nextOccurrence` throws in `pageModel` and the host stays EMPTY.
- `#schedules/t:<id>` needs the mocked `/api/schedules` to list that item (else the hash is replaced); assert hash and
  `.sx-row-btn[aria-expanded="true"]` (precedents: `ui-resume-at` `resumed`, `ui-new-schedule-first` `tickets`). Clicking
  `.sx-row-btn` toggles: read each row once.
- A hold needs two `MouseEvent('click', { detail: 1 })` on the SAME node (`holdAct` repaints, detaching it; only
  `busy.has(key)` stops the second, `ui-schedules-after-card` Cancel row); jsdom's `click()` skips disabled buttons and proves
  nothing.
- **`currentView()` is `parseHash()`, not the shown section:** a view's `history.replaceState` while hidden (Runs list, group
  page, chat cards call `schedulesView.load()`) flips `currentView()` gates and the Runs list stops following frames. Check
  `shown()` after an await before rewriting the hash (probe: `show({ open: unknown })`, hide, `#runs`, `await load()`).
- jsdom refuses focus on a disabled control, so a repaint disabling the pressed button CAN be pinned (focus, `click` with
  `detail: 0`, read `activeElement`). The calendar outside-click reads computed `position` (`''` in jsdom): stub
  `window.getComputedStyle` -> `absolute`.
- Opening the dialog from another page's rig: `POST /api/run` must answer 202 (200 posts once and never routes);
  `/api/workflows` must list the preset `workflowId` (ui-projects-view's `memFetch` drops it → `wf_auto`);
  `#schedules/s:<id>` survives only if `/api/schedules` lists the series.
- **A `run-created` frame gives the app's run no `pipelineId`** (`upsertRun` there passes none): `latestPipelineRun(pid)`
  finds a run only after a `hello` (`runs: [{ runId, pipelineId, status }]`) or a `state` frame with `id`. A "live run of
  this pipeline" row uses those (precedent `ui-chat-open-run` :115-151), its own pipeline id (the file shares one app) and
  a run id that is not the ticket id.
- **A dialog zone-change row must use the "In 1 hour" pick:** "Tonight at 02:00" reads the same date and time in every
  zone and typed fields are re-read in the new zone, so such a row is green before any fix.
- Equivalent: an `etaAt` on a member row (`'next'` never counts down); each At-a-time filter alone (`!t.after`,
  `t.runAt !== AFTER_RUN_AT`).

## Page model and fixtures
- **The empty state hides Earlier** (no tickets/series → examples only): an Earlier or note-row test needs one waiting ticket.
- `load()` reads `/api/schedules/history` only while `host.closest('section.view')` is not `.hidden` (no section = shown).
- List and history load in parallel: assert "reloads after X" by index (`lastIndexOf > indexOf`), never a fixed offset.
- `groupHrefOf`: app.js takes a notice-like `{ pipelineId, ticketId }`, the model passes a group (the view adapts); stubs
  take the notice shape.
- **`GET /api/schedules` also sends** each active series' pending occurrence (`scheduleId`) and every `missed` ticket; `chains`
  is `runChains({ keepDone: true })` (all-done chains stay 14 days, `CHAIN_SHIP_WINDOW_MS`, or while a PR is open). Fixtures
  without these leave `!t.scheduleId`, stoppedChains/done-sequence filters and the `CARRIED` kind check unpinned.
- **A sequence member may arrive with `ticket: null` and no run** (purged 30 days on; every member is inserted with a ticket),
  so it never means "waits": the server reads it `failed` or `skipped`. Seed a month-old line both ways
  (`schedule-model.test.mjs` "a run sequence a month on").
- Sub-daily stepping is slow (`nextOccurrence` rescans the day): 500 steps of a 15-min rule ~170 ms per `pageModel`, and the
  500 cap ends marks after ~5 days; `countOccurrences` is linear. `nextOccurrence` ignores `end.count` without `firedCount`.
- **`ui-schedules-page`'s default history mock ignores the query** (`state.starts` whole, every call): a reader that pages
  until a short page never ends on it; use the file's `historyOf(all)`. Its `ticket()` is due 100 min from now, so a day view
  of today counts it (a "600 rows" row reads 601).
- **Never name a local `toMs` in `pageModel`** (a destructured `{ toMs }` from a new helper): the model imports the function
  `toMs` and calls it from the top, so the shadow throws (TDZ) on every earlier call.
- Mutation-proven rows for holdAct, Needs-you resolve, calendar, hash reset and the 30 s timer are in
  `ui-schedules-page`; a hold row dispatches a `MouseEvent` with `detail`, the destroy row stubs `globalThis.setInterval`
  BEFORE creating the view.

## Seeding One after another for a real-browser proof
Working shapes: `tools/verify-schedules-line-cdp.mjs`.
- Chained `depends_on` removes "Start the next anyway" (`stop.alsoSkips` lists every dependent): seed independent plans (`[]`).
- A Done row's outcome is `.sx-rule` ("Running now", "Finished in 34 min"); `.sx-eta` reads "Open run"; error rows have no
  duration.
- Nothing fires by itself in-process: `markTicketFired` (+ `noteMemberPipeline` for a member). Working needs a live owner
  (`owner_pid` = this process, `owner_host` = `hostname()`, fresh `heartbeat_at`, `isDeadOwner` 90 s) and a run clock
  (`elapsed_since`, `elapsed_ms` 0).
- Head and first card rails OVERLAP by design (`bottom:-8px`/`top:-8px`): check no gap and same x, never edge equality.
