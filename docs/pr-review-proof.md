# PR review: proof of the two open points

Two things had to be proven before the PR review feature is built. This page records what was measured, on 2026-12-13, and what later plans can rely on. Nothing here changed core code.

**Both points passed.** Point 8.1 passes all six checks. Point 8.2 passes: the control mode shows every item of the checkout, and the five other runnable modes load none of them, the two flag sets core emits among them. The `--bare` mode was not run and is not needed. Details below.

## Point 8.1: the review workflow walks in mock mode

**Result: passed (6 of 6 checks).** Test file: `test/pr-review-walk-proof.test.mjs`. Run line: `node tools/test.mjs test/pr-review-walk-proof.test.mjs`.

What the walk proved:

- The fixture graph validates against its own script and agent sidecars.
- The gate, four reviewers, the challenge step, the assemble script and End run to completion on a two-commit repo in mock mode.
- Every reviewer is handed the gate's diff file, and the diff holds the second commit's change (diff binding).
- The assemble script receives the challenged issues, the diff and every reviewer verdict (issues reach assemble).
- The End result is the assemble review, and the run leaves exactly one `impl` review row.
- The `impl` row is a valid verdict: `buildReview` (`src/core/automations.mjs`) turns it into a `COMMENT` review with a body and an inline comment on `src/feature.mjs`, on a line the second commit added.

How the inline comment comes about: `buildReview` makes an inline comment only for a location written `path:line`; any other issue goes into the review body. The mock reviewer names the file alone, so the fixture's assemble script anchors an issue that names a changed file to that file's first changed line in the gate's diff. Real reviewers must be told to write `path:line`.

Facts later plans rely on:

- The gate script is fed through `await`.
- Fan-in is one wire per input plus `awaitAll`.
- A reviewer's verdict stem must differ from `impl-review`.
- Each node needs its own agent key.
- In tests, `scriptsDir` replaces the built-in script layer.
- End writes no verdict. The assemble script's `impl-review` verdict is the review.
- A script cannot end a run early except by throwing (that pauses the run) or by verdict routing (`when: 'blocking'` or `'clean'` into an `or` card before End). This is recorded for the gate plan.

## Point 8.2: which claude spawn mode isolates a checkout's settings

**Result: passed.** Tool: `tools/settings-isolation-probe.mjs`. It builds a checkout that commits a project hook, a local hook, `.mcp.json`, an agent, a command, `CLAUDE.md`, a rule and a skill, each with a marker. It then makes one cheap real call per mode from a sandboxed home folder.

- Date: 2026-12-13
- CLI version: 2.1.333 (Claude Code)
- Model: `claude-haiku-5-5`
- Total cost: 0.0110 USD for the six calls (cap 0.50)
- Credential: the CLI's own sign-in. No `ANTHROPIC_API_KEY` was set.

| Mode | Project hook | Local hook | `.mcp.json` | Agents | Commands | `CLAUDE.md` | Rules | Skills | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` (`--setting-sources project,local`) | loaded | loaded | loaded | loaded | loaded | loaded | loaded | loaded | control: all loaded |
| `user-only` (`--setting-sources user`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | isolated |
| `empty-sources` (`--setting-sources ""`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | isolated |
| `empty-sources-strict` (`--setting-sources "" --strict-mcp-config`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | isolated |
| `core-empty` (`--setting-sources "" --strict-mcp-config --disable-slash-commands`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | isolated |
| `core-user` (`--setting-sources user --strict-mcp-config --disable-slash-commands`) | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | not loaded | isolated |
| `bare-strict` (`--bare --strict-mcp-config`) | not run | not run | not run | not run | not run | not run | not run | not run | not run, not needed |

Why it passes: the control (`baseline`) showed every item, so the fixture is live, and each of the five runnable non-baseline modes loaded none of the checkout's items. The agent's reply listed no `CANARY-` word, and no hook or MCP marker was written. In `user-only`, `empty-sources` and `empty-sources-strict` the skills the agent saw were Claude's own built-in ones (the sandbox home had no user skills), not the checkout's skill. In `core-empty` and `core-user` the agent listed no skill at all: `--disable-slash-commands` turns commands and skills off, so "not loaded" in those two columns is expected there.

The control reads `project,local` because `--setting-sources project` alone never reads `.claude/settings.local.json`; the first run of this probe, whose control was `project` alone, did not load the local hook.

**The modes core uses.** A run that keeps the checkout's settings out of its agents (`noCheckoutSettings`, `runOpts` in `src/core/phases.mjs`) emits one of two flag sets, and both were measured as rows of their own:

- `core-empty`, `--setting-sources "" --strict-mcp-config --disable-slash-commands`: no settings source at all.
- `core-user`, `--setting-sources user --strict-mcp-config --disable-slash-commands`: when the run keeps the person's own settings (`CHECKOUT_FREE_KEEPS_USER`).

Both loaded none of the checkout's items. What the `core-user` row does not show: the sandbox home had no user settings, hooks, agents or skills of its own, so the row says the `user` source loads nothing the checkout commits. It says nothing about what a person's own user settings add.

Plain-word answer for `CLAUDE.md` and skills in the passing modes: a checkout's `CLAUDE.md`, its rules and its skills are not read at all. The agent works without the project's instructions. Anything it must know has to be put in the prompt.

`--bare` mode: not run, not needed. `--bare` skips the CLI's own sign-in and needs an API key, and none was set. Five modes isolate with the CLI's own sign-in, so nothing depends on `--bare`.

## Today's default

Today's pipeline spawn passes `--setting-sources project`, so a checkout's committed project settings, hooks, `.mcp.json`, agents, commands, `CLAUDE.md`, rules and skills load (every `baseline` column above but the local hook). Hooks in `.claude/settings.local.json` do not: `project` never reads the `local` source, which is why the probe's control adds `local`.

Trap in `buildClaudeArgs` (`src/core/engines/claude.mjs`): an empty `settingSources` list drops the flag, so every source loads. An empty list does not mean "no settings". Passing the flag with an empty value (`--setting-sources ""`) is what isolates; core emits it when `noSettingSources` is `true`, which a settings-free run sets (the `core-empty` row).
