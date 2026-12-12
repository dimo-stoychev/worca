---
name: scheduler-ticket-write-traps
description: Facts about scheduler tickets that break new verbs and readers built on them (stale tick writes, run-now answers incl. skipped, run_at after Run now and resumes
paths: src/core/scheduler.mjs, src/core/schedule-*.mjs, ui/routes/scheduled-runs/*.mjs
updated: 2026-12-12T17:55:17.405Z
author: Denislav Prinov
---

Probed 2026-12-12 (Schedules page review, lane A) in-process with `runDueTickets({ start })` stubs.

**A tick writes on a stale snapshot.** `runDueTickets` reads `dueTickets()` once, then awaits `start(t)` per ticket.
`missAfter`, `miss` and the D11 `touchTicket(run_at = now)` are UPDATEs with NO `status` guard (only `claimTicket` has
one). A ticket canceled during that await (DELETE, a bulk cancel) is flipped back to `missed` with a NEW problem
notice when the tick reaches it, and its dependents cascade the same way. Probe: hold `start()` of a timed ticket that
sorts first, cancel an after-ticket whose run ended badly, release: it reads `missed`. Any new bulk cancel inherits it.

**Run now refuses a chained ticket whose predecessor never ran.** `scheduleVerb('run-now')` answers 409 "Start ‘X’
first, or change its source branch" for a `sourceFromPrevious` ticket when `previousBranchesOf` is null: the
predecessor is a canceled, failed or skipped ticket (no pipeline), or a run with no branch record. Every link of a
`runChains` chain past the root has `sourceFromPrevious` (#1096), so a verb that writes (re-arms, resolves notices)
BEFORE calling run-now leaves those writes behind on this 409; the next ticks re-miss the re-armed tickets with fresh
problem notices. Check the predecessor first or write after run-now succeeds.
"Succeeds" means `status === 200` AND `body.status` is `fired` (or `scheduled`/`firing`, still due to fire). Run-now
answers 200 with the TICKET's status: `failed` (start failed) and also `skipped` (the fire-time tag rule refused,
`ui/server.mjs` ~:4199, or a resume ticket whose run is no longer paused, ~:4082). A gate excluding only `failed` still
writes after a skip (review cycle 2 found exactly that in `startChainAnyway`). Allow-list the starting statuses.

**Run now on a waiting one-off keeps its FUTURE `run_at`.** `requestRunNow` sets `forced = 1` only; `markFired` never
moves `run_at` (D11 moves it for after-tickets only). A reader that treats `run_at <= now` as "already started" misses a
run started early until its old slot passes, then dates it there. Use the run's `pipelines.started_at` for a fired
ticket, EXCEPT a resume ticket (`resume_pipeline_id` set): its `pipeline_id` is the paused run's own id, whose
`started_at` is the ORIGINAL start, days earlier (review cycle 2: Earlier misdated usage-limit resumes). Excluding resume
tickets from the early arm is not the fix either (cycle 3): a resume fired EARLY by the page's own Resume now then has
`at = run_at` in the future and vanishes until its slot. Date it by `t.updated_at` (markFired writes it) when
`resume_pipeline_id` is set and `updated_at < run_at`.

**A start refusal moved from schedule time to fire time is a FAILURE, not a skip** (schedule-defragment review,
2026-12-12, probed). Any 4xx from `startRunHandler` at fire is `failed` + a "could not start: ..." notice + `bumpFailure`:
overlap `skip` only sees the series' OWN fired tickets (`previousStillRunning`) and a forced Run now bypasses it, so 3 Run
now presses while another defragment holds the scope paused a new series (`failure_streak`). The one-live-defragment 409
(`liveDefragRun`) is not race-free either: ~8 awaits sit before `runs.set`, and two concurrent `POST /api/run` starts on
one scope both answered 200. Pin a fire-time refusal with a fake live entry + Run now: `failReason` names it.

**A bulk verb over tickets must repeat every side effect of the one-ticket route.** `DELETE /api/schedules/:id` also
calls `releaseAskCard(t)` (a Chat card that scheduled the ticket goes back to `proposed`); a verb that loops
`cancelTicket` leaves such cards `scheduled` on a canceled ticket. Read the single route's whole branch before writing
the loop.

**The page's offer and the server's refusal must read the same facts.** Seen in review cycle 2: the model hid chains for
UNFINISHED sequences only while `sequenceOwned` refuses any `run_sequence_members` row, and `canStart` read the
predecessor's `pipelineId` while run-now needs `previousBranchesOf`. Each mismatch is a button that 409s on every press.
Likewise a count sent for a re-check (`expect`) must come from data the server also counts: `GET /api/schedules`
tickets are `LIMIT 500` by `run_at` (sentinel after-tickets cut first, missed ones never purged), so count chain members
from a server-given `ticketStatus`, never from that list.
- "Owned by a run sequence" (fix cycle 2, `sequenceOwned` in `src/core/schedule-chains.mjs`): ask `sequenceOfTicket`
  FIRST and let the sequence's state decide (`readRunSequence(id).state` `done`/`canceled` = finished). The `after.policy
  === 'hold'` test is only for a held ticket no sequence lists (an older try): a SKIPPED member's ticket keeps `hold`
  and stays `missed` in a `done` sequence, so a hold-first check refuses every row that extends a finished sequence.
- **A button whose label names a member must send that member's id, and the verb must 409 on a mismatch** (cycle 3).
  `startChainAnyway` re-picks N as "the first missed member" at press time and `skipMember` skips whatever is stopped
  NOW: with only `{ chainId }` sent, a stale tab's "Start run 2 anyway" on a fork started run 3 (a paid run nobody
  named). `expect` on cancel-waiting is the same rule for a count; every verb a label names needs it.
- **A skipped sequence member: read its `skipped` flag, never its ticket.** `GET /api/run-groups` members carry
  `skipped: true` (from `run_sequence_members.skipped_at`; added by the runs-wait-in-line run, 2026-12-12) and no other
  member state. Its ticket is a TRAP twice: a Skip leaves it `canceled`, which a ticket-status reader takes for
  `failed` or still to come; and `purgeScheduler` (every server start) deletes canceled/failed tickets after 30 days,
  so the member then arrives with `ticket: null`, which the Schedules model's `seqState` reads as `waiting`. A filter
  that checks only the state (review cycle 2: `listed = ms.filter(m => m.state === 'waiting')`) drew such a member as
  the next waiting card, under the wrong head. Earlier: "Start run N anyway" named such a member, and the press
  skipped the stopped run and ended the sequence with nothing started. Pin with a member that has `skipped: true` and
  no ticket.
