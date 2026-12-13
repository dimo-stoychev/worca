# PR review: proof of the two open points

Two things had to be proven before the PR review feature is built. This page records what was measured, on 2026-12-13, and what later plans can rely on. Nothing here changed core code.

**Stopped: no later plan is built.** Neither point passed in full. Point 8.1 has one failing assertion; point 8.2 is inconclusive (the control mode did not show every item, and the `--bare` mode could not run). Details below.

## Point 8.1: the review workflow walks in mock mode

**Result: fail (5 of 6 checks pass).** Test file: `test/pr-review-walk-proof.test.mjs`. Run line: `node tools/test.mjs test/pr-review-walk-proof.test.mjs`.

What the walk proved (these checks pass):

- The fixture graph validates against its own script and agent sidecars.
- The gate, four reviewers, the challenge step, the assemble script and End run to completion on a two-commit repo in mock mode.
- Every reviewer is handed the gate's diff file, and the diff holds the second commit's change (diff binding).
- The assemble script receives the challenged issues, the diff and every reviewer verdict (issues reach assemble).
- The End result is the assemble review, and the run leaves exactly one `impl` review row.

What failed:

- `walk: the impl row is a valid verdict the review automation can post`. `buildReview` returned a `COMMENT` review with an empty `comments` list, so the assertion that some inline comment targets `src/feature.mjs` failed. Raw output:

```
{"event":"COMMENT","body":"<!-- worca:automation -->\n### Worca review\n\n1 issue(s) from 5 verdict(s)\n\n- **major**: Unhandled empty-string input — feature(\"\") returns \"\" but the plan expects a thrown error. (`src/feature.mjs`)","comments":[]}
```

Cause: the issue's location is `src/feature.mjs` with no line number. `buildReview` (`src/core/automations.mjs`) only makes an inline comment for a location written `path:line`; any other finding goes into the body. So the review is still valid and postable. The test (or the mock reviewer's location) expects a line that is never given. A later plan should either give the mock reviewer a `path:line` location or relax that one assertion. Real reviewers must be told to write `path:line`.

Facts later plans rely on:

- The gate script is fed through `await`.
- Fan-in is one wire per input plus `awaitAll`.
- A reviewer's verdict stem must differ from `impl-review`.
- Each node needs its own agent key.
- In tests, `scriptsDir` replaces the built-in script layer.
- End writes no verdict. The assemble script's `impl-review` verdict is the review.
- A script cannot end a run early except by throwing (that pauses the run) or by verdict routing (`when: 'blocking'` or `'clean'` into an `or` card before End). This is recorded for the gate plan.

## Point 8.2: which claude spawn mode isolates a checkout's settings

**Result: inconclusive.** Tool: `tools/settings-isolation-probe.mjs`. It builds a checkout that commits a project hook, a local hook, `.mcp.json`, an agent, a command, `CLAUDE.md`, a rule and a skill, each with a marker. It then makes one cheap real call per mode from a sandboxed home folder.

- Date: 2026-12-13
- CLI version: 2.1.333 (Claude Code)
- Model: `claude-haiku-5-5`
- Total cost: about 0.018 USD (cap 0.50)
- Credential: the CLI's own sign-in. No `ANTHROPIC_API_KEY` was set.

| Mode | Project hook | Local hook | `.mcp.json` | Agents | Commands | `CLAUDE.md` | Rules | Skills |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` (`--setting-sources project`) | loaded | not loaded | loaded | loaded | loaded | loaded | loaded | loaded |
| `user-only` (`--setting-sources user`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded |
| `empty-sources` (`--setting-sources ""`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded |
| `empty-sources-strict` (`--setting-sources "" --strict-mcp-config`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded |
| `bare-strict` (`--bare --strict-mcp-config`) | unknown | unknown | unknown | unknown | unknown | unknown | unknown | unknown |

Why it is inconclusive: the control (`baseline`) must show every item, and it did not show the local hook. That is expected, not a leak: `--setting-sources project` does not read `settings.local.json`, so the probe's control should use `project,local`. The probe's one allowed repair is to the checkout builder only, and this cannot be fixed there, so it was not repaired. The fix belongs in the probe's `baseline` mode flags and needs a re-run.

What the three runnable non-baseline modes did show: none of the checkout's items were loaded, in any of them. The agent's reply listed no `CANARY-` word, and no hook or MCP marker was written. The skills the agent saw in those modes were Claude's own built-in ones (the sandbox HOME had no user skills), not the checkout's skill.

Plain-word answer for `CLAUDE.md` and skills in the passing modes: a checkout's `CLAUDE.md`, its rules and its skills are not read at all. The agent works without the project's instructions. Anything it must know has to be put in the prompt.

`--bare` mode: not run ("needs ANTHROPIC_API_KEY"). `--bare` skips the CLI's own sign-in and needs an API key. Open question for the settings-free agent mode plan: is an API key acceptable on native installs? Until that is answered, `--bare` stays unproven.

## Today's default

Today's pipeline spawn passes `--setting-sources project`, so a checkout's committed project settings, hooks, `.mcp.json`, agents, commands, `CLAUDE.md`, rules and skills load (the `baseline` row above). Hooks in `.claude/settings.local.json` do not: `project` never reads the `local` source (the baseline's `hookLocal` is false).

Trap in `buildClaudeArgs` (`src/core/engines/claude.mjs`): an empty `settingSources` list drops the flag, so every source loads. An empty list does not mean "no settings". Passing the flag with an empty value (`--setting-sources ""`) is what isolates, and core cannot emit it today.
