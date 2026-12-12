---
name: running-time-on-the-wire
description: Where a page gets "running now · N min" for a run it did not start (chains, run sequences, after-tickets); read before showing a live run duration, or wording a
updated: 2026-12-12T17:46:55.587Z
author: Denislav Prinov
---

Checked 2026-12-12 (Schedules "runs wait in line" plan, checkpoint `ecea7d9ed`).

**What the wire did NOT carry at `ecea7d9ed`.** None of these carried a start time or a run clock (the fix cycle added
`runStatus`/`runningSince` to `runChains` members, `runningSince` to the other two, and `skipped` to sequence members):
- `runChains` members (`src/core/scheduler.mjs`; `CHAIN_PIPELINE_SQL` selected `started_at` only to build `endedAt`);
- the wire `ticket.after` (`ui/server.mjs` `withAfter` → `predecessorState` → `pipelineGate` base `{ pipelineId, title,
  status }`; `PIPELINE_REF_SQL` has no clock columns);
- GET `/api/run-groups` sequence members (`src/core/run-groups.mjs` `pipelineRows` SELECT).

**Do not use `started_at`.** It is written on insert only, so after a pause and resume it still holds the FIRST start,
and "now − started_at" counts the paused hours too.

**Use the run clock.** `pipelines.elapsed_ms` holds the folded run time, and `elapsed_since` the epoch ms the clock has
run since (NULL while parked, or for rows from before the clock).
- While the row is live (`LIVE_PIPELINE`), `elapsed_since - elapsed_ms` is a fixed "running since" instant, and
  `now - that` is the run's own elapsed time.
- `rowElapsedMs` (`src/core/artifacts.mjs`) is no substitute: it credits only up to `heartbeat_at`, never now.

**Keep any new wire key conditional** (`...(since != null ? { runningSince } : {})`). `test/api-schedules.test.mjs`
(~:435) deepEquals `ticket.after` as exactly `{ kind, id, policy, title, status, pipelineId }`. Its seeded rows have
`elapsed_since` NULL, so a conditional key keeps it green.

**The `withAfter` line can take the spread without adding a line.** `ui/server.mjs` sits about 210 lines under its cap.

**A head built from a `runChains` member alone cannot tell paused from running** (review cycle 1 of this plan, 2026-12-12,
major). The plan put the clock on `ticket.after` and sequence members only ("chain members need none"), but a chain
whose runs have all started has no waiting ticket to read `after` from. Its head was `enrich(lastOn, null)`: `runChains`
gives a paused run `state: 'current'` (`OPEN_PIPELINE`) and its member carries no `status`, so a paused last run read
"running now" with the live halo, and a running one had no minutes. The same missing status titled a person-STOPPED
chain run "ended with an error" while its head (read off the next ticket's `after.status`) said "was stopped". Any
surface that words a chain member's run state needs the run's status (and the clock) on the `runChains` member itself.
- **Name it `runStatus`, never `status`** (cost a fix-cycle pass). `ui/public/app.js` `memberRun` (~:36692) treats any
  member with `status` as a `/api/run-groups` member: `if (m.status) return { status: m.status, pr: runPrFor(null, m.pr),
  ... }`, so a chain member carrying `status` loses its `prUrl` on the Runs list. No test read both. `headWords`
  already reads `runStatus`; `test/scheduler.test.mjs` pins `'status' in member === false`.

**Sequence members carry no skipped state either.** A skipped member's ticket is `canceled`; a reader of ticket status
counts it as still to come, so "the waiting cards" of a sequence after Start the next anyway included the skipped run
and the run now going ("2nd in line", "3 runs wait their turn"). Filter by a real waiting ticket status, or carry
`skipped` from `run_sequence_members.skipped_at` (see [[scheduler-ticket-write-traps]]).
