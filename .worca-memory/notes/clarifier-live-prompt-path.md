---
name: clarifier-live-prompt-path
description: Before changing what a Clarify step is told: buildClarifyPrompt in phases.mjs is not the live path.
paths: src/core/phases.mjs, src/core/graph/executor.mjs
updated: 2026-12-19T10:44:37.991Z
author: Bulibas
---

`buildClarifyPrompt` (`src/core/phases.mjs`) has no production caller; only tests call it. The live clarifier prompt is
built in `src/core/graph/executor.mjs` (`baseInstruction`, `runClarifierExecution`). Both paths spawn through `runOpts`
(phases.mjs), so a block every step must see belongs there.
