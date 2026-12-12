---
name: schedules-page-fixture-traps
description: Read before writing or porting a jsdom test or a CDP proof of the Schedules page (schedules-view.mjs / pageModel): fixture and seed shapes that blank the page,
paths: test/schedules-view*.test.mjs, test/ui-schedules*.test.mjs, test/schedule-model.test.mjs, ui/public/schedules-view.mjs, ui/public/scheduled-runs/schedule-model.mjs, tools/verify-schedules*-cdp.mjs
updated: 2026-12-12T18:00:48.713Z
author: Denislav Prinov
---

Found writing the page rewrite (2026-12-12, p2t2). Each cost a cycle; none raises an error a test reports.

- **A series fixture's `rule` needs `anchor`** (and `end`): `{ freq: 'daily', interval: 1, time: '02:00', tz, anchor:
  '2026-01-01', end: { type: 'never' } }`. Real rules always carry one (`normalizeRule` seeds it), but an old-style
  fixture without it makes `nextOccurrence` throw inside `pageModel`, so `paint()` throws and the host stays EMPTY: every
  selector reads null and the failures look like markup bugs.
- **The empty state hides Earlier.** With no tickets and no series the model returns `empty` and the page paints the
  examples only: no `.sx-earlier` strip, even with history starts and feed notices. A test of Earlier or of note rows
  needs one waiting ticket.
- **A hidden page reads no history.** `load()` asks `/api/schedules/history` only while `host.closest('section.view')`
  is not `.hidden`; a host outside any section counts as shown.
- **List and history load in parallel**, so the call log's order between `GET /api/schedules` and
  `GET /api/schedules/history` varies: assert "the list reloads after X" by index (`lastIndexOf > indexOf`), never by
  a fixed offset from the end.
- **`groupHrefOf` contracts differ.** app.js `groupHrefOf(n)` takes a notice-like `{ pipelineId, ticketId }`; the model
  calls `groupHrefOf(group)`. The view adapts (asks by the first member that has either id); a test stubbing the dep
  must take the notice shape.
- **What `GET /api/schedules` really sends** (model review, 2026-12-12): `tickets` also holds each active series' pending
  occurrence (`scheduleId` set) and every `missed` ticket; `chains` is `runChains({ keepDone: true })`, so an ALL-DONE
  chain stays listed for 14 days (`CHAIN_SHIP_WINDOW_MS`) or while its PR is open. Fixtures without these left
  `!t.scheduleId`, the stoppedChains sequence filter, the done-sequence filter and the `CARRIED` kind check unpinned.
- **Stepping a sub-daily rule is slow.** Each `nextOccurrence` call rescans the day's slots through `zonedToUtc`: 500
  steps of a 15-min rule cost ~170 ms per `pageModel` call (hourly ~50 ms), and the 500 cap ends a 15-min series' marks
  after ~5 days. One generator pass (`countOccurrences`) is linear. `nextOccurrence` ignores `end.count` unless given
  `firedCount` (the series' `runsCount`).
- **A run-sequence member can arrive with `ticket: null` and no run** (runs wait in line, review cycle 2, a whole
  cycle): `purgeScheduler` deletes canceled, failed, skipped and fired tickets 30 days after their last update (every
  server start), and `/api/run-groups` then sends the member with neither. Every member is inserted WITH a ticket, so
  such a member is a purged one, never a waiting one: the server's `memberStateOf` reads it `failed` (or `skipped` by
  `skipped_at`, sent as `skipped: true`). The model's `seqState` read it `waiting` and drew a skipped run, or a stopped
  line's own stop run, as the next card. Fixtures with `ticket: null` meaning "still waits" are wrong; seed a month-old
  line both skipped and plain (`test/schedule-model.test.mjs` "a run sequence a month on").
- Mutation-proven rows for the view's guards (holdAct, Needs-you resolve, calendar, show's hash reset, the 30 s timer)
  live in `test/ui-schedules-page.test.mjs`; a hold row must dispatch a `MouseEvent` with `detail` (jsdom `click()`
  sends detail 1 only through `press`), and the destroy row stubs `globalThis.setInterval` BEFORE creating the view.

## Seeding One after another for a real-browser proof (runs wait in line, 2026-12-12)

Each cost a proof run; the seeds in `tools/verify-schedules-line-cdp.mjs` are the working shapes.
- **Chained `depends_on` removes "Start the next anyway".** A stopped sequence's `stop.alsoSkips` lists every member
  that depends (through `depends_on`) on the failed one, and the stop card offers start-anyway only for a member outside
  that list. Grown members seeded with `[k - 1]` gave a card with Open run only; board 6 needs independent plans (`[]`).
- **A Done row's outcome is its `.sx-rule`** ("Running now", "Finished in 34 min"); its `.sx-eta` reads "Open run". Done's
  error rows carry no duration ("Ended with an error"), whatever a board draws.
- **Nothing fires by itself in a proof's in-process server** (no scheduler, no boot maintenance): fire with
  `markTicketFired` (+ `noteMemberPipeline` for a sequence member). A row reads as working only with a live owner
  (`owner_pid` = this process, `owner_host` = `hostname()`, a fresh `heartbeat_at`: `isDeadOwner`'s 90 s) and a run clock
  (`elapsed_since` = start ms, `elapsed_ms` 0: `runningSinceOf`).
- **The head rail and the first card's rail OVERLAP by design** (head `bottom:-8px`, card `top:-8px` across the 8 px
  gap, as the boards draw). A check "head rail bottom equals card rail top" can never pass: assert no gap and the same x.
