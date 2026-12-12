---
name: running-time-on-the-wire
description: Where a page gets "running now · N min" for a run it did not start (chains, run sequences, after-tickets); read before showing a live run duration outside the r
updated: 2026-12-12T15:58:30.958Z
author: Denislav Prinov
---

Checked 2026-12-12 (Schedules "runs wait in line" plan, checkpoint `ecea7d9ed`).

**What the wire does NOT carry.** None of these carries a start time or a run clock:
- `runChains` members (`src/core/scheduler.mjs`; `CHAIN_PIPELINE_SQL` selects `started_at` only to build `endedAt`);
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
