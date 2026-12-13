---
name: decomposed-run-scaffolding
description: Worth reading when implementing or reviewing a decomposed (parallel-task) run whose shell module loads sibling modules that other tasks write.
updated: 2026-12-13T13:37:18.704Z
author: Denislav Prinov
---

**Scaffolding from parallel tasks outlives the phase and becomes a silent failure** (setup guide, 2026-12-13, review M2).
- Task 3's shell looked up the step painters with `await import()` wrapped in `optionalModule`: a missing module meant "a sibling has not
  written it yet", so it painted a heading-only stub and a stand-in Copilot flow. The reason went away once every task landed, but the code
  stayed. In a browser, a 404, a 500 or a stale cache after a deploy is `TypeError: Failed to fetch dynamically imported module`, which the
  lookup counted as "not there". The person got an empty step that the gates still let them Continue and Apply through.
- The integration task must turn every such lookup into static imports and delete the stub path and its exported readiness promise
  (`guideReady`), including the test rig's `await` of it. Pin it with a module-source row: one `^import { … } from './x.mjs';` per module,
  and no `import(`.
- When a plan says "the shell paints through these modules", a DEVIATIONS line about a dynamic lookup "until siblings land" is a to-do for the
  integration task, not a settled deviation.

**A screen that clears its "done" state before a request leaves no way out when that request is refused.** `startApply` set `S.done = null`
(so Applying's foot shows only "Working…") and on a refused non-202 answer set only `S.error`. Applying then stayed on "Working…" with no
button, for good. Applying's own Retry had this bug before Try again was moved there. Any flow that clears a screen's end state up front needs
a refusal path that sets it again (here `S.done = { ok: false, retry }`: Close + Retry + the line). Pin it with a 500 answer to the second POST.
