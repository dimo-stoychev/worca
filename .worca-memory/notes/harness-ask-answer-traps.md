---
name: harness-ask-answer-traps
description: Read before adding an automatic answer path, timer-started async work or a per-run flag to RunHarness, or a field to the resume point or default run options.
paths: src/core/run-harness.mjs, src/core/orchestrator.mjs, ui/server.mjs, tools/smoke-tree.mjs
updated: 2026-12-19T17:16:08.893Z
author: Bulibas
---

**Answers and question events**
- The `--yes` branch in `RunHarness._ask` returns its answer directly and never installs `pendingQuestion` or calls
  `answer()`: no `answeredBy`, no actor row in `pipeline_events`, absent from get_run `actions`. An answer that must be
  attributed goes through `answer(id, payload, by)`.
- `_ask` emits `question` BEFORE it installs `pendingQuestion` (inside the Promise executor), and Away mode arms itself
  (`_nightArm`) synchronously AFTER the emit, so `orch.state.night` is empty inside a `question` handler. Anything
  reacting to the event, or a timer armed from it, defers at least one tick (`setImmediate`/`setTimeout`).
- The web server clears `entry.pendingQuestion` ONLY through `resolvePending` (a `question-resolved` broadcast), which
  `answerRun` calls after a human answer. A harness that answers itself must emit an event `wireRun` maps to
  `resolvePending`, or every tab keeps a stale question card.
- `pendingQuestion` is never persisted: a resume re-asks the question (a gate's hold survives in the scheduler
  snapshot). Gate asks come only once a loop wire spent its `maxCycles`; the payload carries critical and major issues only.

**Async work a harness TIMER starts** (night decider, backoffs) cost a review cycle four times. Apply all five:
1. Abort on stop AND pause: `stop()` aborts only `this.abort`, pause only `this.pauseAbort`. Pass
   `AbortSignal.any([this.abort.signal, this.pauseAbort.signal])`, as the orchestrator does, or Stop leaves the child
   running and books its cost on the stopped run.
2. After every `await`, re-check that `pendingQuestion` is the same question, resolve the config again, and re-check the
   per-run override and the global toggle: switching the feature off must cancel a decision already in flight.
3. A `this.auto` (`--yes`) run must never hang: catch the fire-and-forget rejection and fall back to the auto answer; if
   even the fallback fails, reject the ask.
4. A cancel is not a failure: when rule 1's signal aborts the call (the user answered, Stop, pause), write no `warn`
   "… failed" line for the abort code (Clef pre-pass `_nightClef`, code `'aborted'`, 2026-10-19); keep the record's error
   status if needed. Test with a fetch stub that rejects only on `init.signal` abort, answering while the call is in flight.
5. Counters also written to `policy_state`, the run view or metrics (`_persistPolicyState`) restart at 0 in the
   constructor: reload them from the DB when resume sets `this.pipeline`, or the first write after a resume overwrites
   the stored totals. Counters that must survive a pause (decisions made, extra cycles granted) belong in the DB.

**Pause semantics.** `_pauseFor(reason, …)` returns `true` even when the pause is REFUSED (`false` only for an
already-requested pause, a stop or an abort): on an `idle` or other non-`running` run it records `pauseReason`, calls
`pause()`, which refuses, and still returns `true`. A caller that needs "did it pause" checks `state.status === 'running'`
first (night mode's guardrail does). `pause()` is a no-op unless `running`, so a unit test of a pause path sets
`orch.state.status = 'running'`. A promise rejected during a fake-clock `tick()` with no handler yet fails node:test as
an unhandled rejection: create the `assert.rejects(p, …)` promise BEFORE the tick, await it after.

**Per-run flags and the resume point.** The UI resume passes only `resume: saved` — neither `auto` nor any start flag —
and the point does not store `auto`. A per-run flag must be written into the point (orchestrator.mjs pause point
builder) and read back in the harness constructor, or the first pause loses it. But `tools/smoke-tree.mjs` normalises
every DB row of the smoke's WORCA_HOME (JSON columns parsed and key-sorted, volatile columns dropped), `pipelines.resume_point`
included, so a field `_buildResumePoint` writes on EVERY run (e.g. `claude: { engine: 'claude' }`) breaks the 8/8
"default run must not change" identity of base vs head smokes. The point's `claude` blob carries only set fields and
omits default values (`test/orchestrator-resume-model.test.mjs` pins `deepEqual({ model, effort })` and
`claude === undefined` when nothing was named), so a missing field must read back as the default, also for points
written before the field existed. After the harness constructor `this.claude.engine` is always set
(`selectRunEngine(... || 'claude')`): read `this.opts.claude?.engine` to tell "the caller named an engine" from the
default (the CLI and the UI server pass `engine` only when given one).

**Testing parallel asks.** `G_PARALLEL` in `test/orchestrator-questions.test.mjs` (implementer + planner) does NOT run its two nodes at the same time: one is spawned after the other has finished, so a "sibling answered while I waited" test passes without the code under test. Use two planner nodes and hold both first calls on a barrier. A stubbed form ask needs `kind: 'form'`, or the stored row has no `formAnswer`.
