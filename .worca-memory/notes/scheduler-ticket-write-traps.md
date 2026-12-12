---
name: scheduler-ticket-write-traps
description: Adding a scheduler verb or reader (run-now, bulk cancel, chains, sequences) or showing a live run's duration or state from the wire: ticket and clock traps
paths: src/core/scheduler.mjs, src/core/schedule-*.mjs, src/core/run-groups.mjs, src/core/run-sequences.mjs, ui/routes/scheduled-runs/*.mjs, ui/server.mjs, ui/public/app.js, ui/public/schedules-view.mjs, ui/public/scheduled-runs/*.mjs
updated: 2026-12-12T20:00:19.542Z
author: Denislav Prinov
---

## Writes and verbs
- **A tick writes on a stale snapshot.** `runDueTickets` reads `dueTickets()` once, then awaits `start(t)` per ticket;
  `missAfter`, `miss` and the D11 `touchTicket(run_at = now)` have NO `status` guard (only `claimTicket` does). A ticket
  canceled during that await flips back to `missed` with a new problem notice, cascading to dependents. Any bulk cancel
  inherits it.
- **Run now refuses a chained ticket whose predecessor never ran:** 409 "Start ‘X’ first…" for a `sourceFromPrevious` ticket
  (every chain link past the root) when `previousBranchesOf` is null. A verb that writes before calling run-now leaves the
  writes behind: check the predecessor first or write after success.
- "Success" is `status === 200` AND `body.status` `fired` (or `scheduled`/`firing`): run-now also answers 200 with `failed` and
  `skipped` (tag rule, `ui/server.mjs` ~:4199; resume ticket whose run is no longer paused, ~:4082). Allow-list, don't
  exclude `failed`.
- **Run now on a waiting one-off keeps its FUTURE `run_at`** (`requestRunNow` sets `forced` only; D11 moves it for
  after-tickets only). Date a fired ticket by the run's `pipelines.started_at`, EXCEPT a resume ticket (`resume_pipeline_id`:
  its `started_at` is the original start): date it by `t.updated_at` when `updated_at < run_at`, else an early Resume now
  vanishes until its slot.
- **A start refusal moved to fire time is a FAILURE, not a skip:** any 4xx from `startRunHandler` is `failed` + "could not
  start" notice + `bumpFailure`; overlap `skip` sees only the series' own fired tickets and Run now bypasses it (3 presses
  while another defragment holds the scope pause a new series, `failure_streak`). The one-live-defragment 409
  (`liveDefragRun`) is not race-free (~8 awaits before `runs.set`). Pin with a fake live entry + Run now: `failReason`.
- **A bulk verb must repeat every side effect of the one-ticket route:** `DELETE /api/schedules/:id` also calls
  `releaseAskCard(t)`; a loop over `cancelTicket` leaves Chat cards `scheduled` on a canceled ticket.
- A series' Run now (`runScheduleNow`, forced ticket) resolves no notice on the server (a ticket's `requestRunNow` does): a
  "missed series" card whose client resolve fails stays armed, and a second press starts a second paid run.

## Page offers must match server refusals (each mismatch is a button that 409s every press)
- A count sent for a re-check (`expect`) must come from data the server also counts: `GET /api/schedules` tickets are `LIMIT
  500` by `run_at` (sentinel after-tickets cut first, missed never purged), so count chain members from `ticketStatus`.
- "Owned by a run sequence" (`sequenceOwned`, `src/core/schedule-chains.mjs`): ask `sequenceOfTicket` FIRST and let the
  sequence's state decide (`done`/`canceled` = finished). `after.policy === 'hold'` is only for a held ticket no sequence
  lists: a skipped member's ticket keeps `hold`, `missed`, inside a `done` sequence.
- **A button naming a member must send that member's id and the verb 409 on mismatch:** `startChainAnyway` re-picks "the first
  missed member" and `skipMember` skips whatever is stopped now; a stale tab started run 3 (a paid run nobody named) on
  "Start run 2 anyway". `expect` on cancel-waiting is the same rule for a count; every verb a label names needs it.
- `canStart` must read what run-now needs (`previousBranchesOf`, not the predecessor's `pipelineId`).
- **Every one-ticket verb (run-now, cancel, patch) answers 409 on a ticket ANY sequence lists, a finished one's too**
  (`scheduleVerb`, `ui/server.mjs` ~:4406, `sequenceTicketRefused` = `!!sequenceOfTicket`). The chain verbs differ: they
  refuse only a LIVE sequence. So a Needs you one-off card (Run now, Cancel it, Reschedule; `schedule-model.mjs` ~:501) for
  a `missed` ticket of a done sequence is three dead buttons with no Dismiss (PR 1923 fixes refine, 2026-12-12): gate such
  cards on the model's `seqOwned({ ticketId })`, and build the fixture as the server sends it (the missed ticket in `tickets`).

## Skipped sequence members
Read the member's `skipped: true` flag (`GET /api/run-groups`, from `run_sequence_members.skipped_at`), never its ticket: a
Skip leaves it `canceled` (read as failed or still to come), and `purgeScheduler` deletes it after 30 days, leaving `ticket:
null` (the model's `seqState` reads `waiting`). A state-only filter drew a skipped run as the next card. Pin with `skipped:
true` and no ticket.

## Running time and run state on the wire
- **Do not use `started_at`** for "running now · N min": written on insert only, so it counts paused hours after a resume.
- Use the run clock: `pipelines.elapsed_ms` (folded time) and `elapsed_since` (epoch ms, NULL while parked or old rows). While
  live (`LIVE_PIPELINE`), `elapsed_since - elapsed_ms` is a fixed "running since". `rowElapsedMs` (`artifacts.mjs`) credits
  only to `heartbeat_at`.
- The wire carries `runStatus`/`runningSince` on `runChains` members and `runningSince` on `ticket.after` (`withAfter`,
  `ui/server.mjs`; takes the spread without a new line) and `/api/run-groups` members.
- **Keep new wire keys conditional** (`...(since != null ? { runningSince } : {})`): `api-schedules` (~:435) deepEquals
  `ticket.after` as `{ kind, id, policy, title, status, pipelineId }`.
- **A surface wording a chain member's state needs status on the member itself** (no waiting ticket to read `after` from): a
  paused run is `state: 'current'` and otherwise reads "running now"; a stopped one "ended with an error".
- **Name it `runStatus`, never `status`:** app.js `memberRun` (~:36692) treats any member with `status` as a `/api/run-groups`
  member and drops its `prUrl`; `test/scheduler.test.mjs` pins `'status' in member === false`.
