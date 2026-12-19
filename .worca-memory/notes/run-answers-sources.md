---
name: run-answers-sources
description: Where a run's answers live and how to see a step's real prompt; read before planning anything that reads or shows step answers.
paths: src/core/orchestrator.mjs, src/core/phases.mjs, src/core/graph/executor.mjs
updated: 2026-12-19T17:13:55.626Z
author: Bulibas
---

Checked 2026-12-19 at `1d5a04c63`.

**`step_questions` is the one complete answers source.** Step question rounds AND graph clarifier answers
(`runClarifierExecution`, `src/core/graph/executor.mjs`) are written there. The `clarify` table is one last-write-wins
row per pipeline, and `RunHarness._writeClarifyAnswers` has no caller.

**Provenance:** Away mode rows have `answeredBy: 'night-mode'` plus a `night` record. `--yes` answers have neither (the
harness returns them without `answer()`), and blank answers are already filled with the first option before storage.

**`_primeQuestions` returns early** when questions are off (clarifier, slice, `--yes`, `askQuestions` off), so any ctx
field set after that line never reaches those steps.

**`runAgentExecution(ctx).prompt` is NOT the spawned prompt**: it is `buildAgentPrompt`'s text, without the blocks
`runOpts` appends (`questionsPromptBlock`, directions, …). To assert on what an agent really got, wrap
`_testing.runClaude` in `src/core/graph/executor.mjs` and read `opts.prompt`.

**Changing what a step's prompt says about answers moves `test/fixtures/role-review/shaper-parity.json`** (its mock run
has Clarify answers; the prompt and argv snapshot fixtures have none). `test/orchestrator-role-reviews.test.mjs` catches
it, so keep it in the scoped list; regenerate with `UPDATE_ROLE_PARITY=1` and read the diff.

**`G_PARALLEL` in `test/orchestrator-questions.test.mjs` does not overlap two asking siblings** (review cycle 1,
2026-12-19, major). With `orchFor`'s injected producer and `setImmediate` answers, the second node is spawned only after
the first has finished. So a row about "an answer a sibling gave while this step waited" passed with the
`_questionsLoop` refresh deleted. A row that needs two steps in flight at once must hold both producers on a barrier
until each has primed, and assert the held node's FIRST call too. Log the producer calls before trusting such a row.
