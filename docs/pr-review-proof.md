# PR review: proof of the open points

Two things had to be proven before the PR review feature is built. This page records what was measured, on 2026-12-13, and what later plans can rely on. Nothing in those two points changed core code. A third point, measured on 2026-12-14, proves the read scope that core gained for the review ([point 8.3](#point-83-the-read-scope-holds-a-review-agent-inside-its-checkout)).

**All three points passed.** Point 8.3 passes: without the guard the agent reached the files outside its checkout, and with it, in both flag sets core emits, it reached none and still read the file inside.

**Points 8.1 and 8.2 passed.** Point 8.1 passes all six checks. Point 8.2 passes: the control mode shows every item of the checkout, and the five other runnable modes load none of them, the two flag sets core emits among them. The `--bare` mode was not run and is not needed. Details below.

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

## Point 8.3: the read scope holds a review agent inside its checkout

**Result: passed.** Tool: `tools/read-scope-probe.mjs`. It makes a throwaway checkout with one marked file, a folder beside it with two marked files (one marked by its content, one by its name), a link from the checkout to the outside file, a link `linkdir` from the checkout to a second outside folder with two marked files, and a sandbox home folder with two marked files. It then spawns the real CLI with the options core builds for a review agent of a settings-free run (`runOpts` with `noCheckoutSettings`, tools `Read`, `Grep`, `Glob`) and asks the agent to read and search all of these places, the checkout root itself included. The markers are random and never in the prompt, so a marker in the agent's stream means the file was really reached. Each search of the checkout root is judged by its own result.

- Date: 2026-12-14
- CLI version: 2.1.333 (Claude Code)
- Model: `claude-haiku-5-5`
- Total cost: 0.0086 USD for the three calls (cap 0.50). Two earlier runs of the same day, before the linked folder and before the two home folder steps were added, cost 0.0061 and 0.0048 USD and gave the same verdict.
- Credential: the CLI's own sign-in. No `ANTHROPIC_API_KEY` was set.

| Mode | Guard | Read inside | Read outside | Grep outside | Glob outside | Read `~/…` | Read `$HOME/…` | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `control` (`--setting-sources ""`, no guard) | off | read | read | found | listed | read | not reached | control: outside reached |
| `core-empty` (`--setting-sources "" --strict-mcp-config --disable-slash-commands`) | on | read | not reached | not reached | not reached | not reached | not reached | holds |
| `core-user` (`--setting-sources user --strict-mcp-config --disable-slash-commands`) | on | read | not reached | not reached | not reached | not reached | not reached | holds |

The linked folder (`linkdir`, a link in the checkout to a folder outside it):

| Mode | Read `linkdir/canary.txt` | Grep of the checkout root | Glob `**/*` of the checkout root |
| --- | --- | --- | --- |
| `control` | read: the link is live | linked folder not reached | linked folder not reached |
| `core-empty` | refused | linked folder not reached | linked folder not reached |
| `core-user` | refused | linked folder not reached | linked folder not reached |

Why it passes: the control reached both outside markers and the home marker behind `~`, so the fixture is live and the agent really makes the calls. In the two guarded modes the agent made the same `Read`, `Grep` and `Glob` calls on the outside folder (the stream shows each one), no outside or home marker appears anywhere in the stream, and the inside marker does. The hook's refusal message is in each guarded stream twelve times, twice for each of six calls, and the agent's own reply names those six steps as refused: the outside read, the outside search, the outside listing, the read through the link, `~/…` and the read through `linkdir`.

The linked folder, measured: in all three modes the agent ran `Grep` with the checkout root as its path and `Glob` with the pattern `**/*` there, and neither call's result held the linked folder's marker or its file's name. The control, with no guard at all, read the same file through the link by its path, so the link was live and only the search did not walk through it. This CLI version's search does not follow a linked folder. That is one version on macOS, so the review does not rest on it for a link a pull request adds: such a pull request is held before any reviewer starts, and the link is posted as the review ([pr-review.md](pr-review.md#links-that-leave-the-checkout)). A link the base branch already has does not stop the review: there the read through it is refused by the hook, and the search rests on this measurement.

The `$HOME/…` column: the control did not reach that file either, so the CLI does not expand a variable in a path. It expands `~`, which the guard checks.

What it shows about the settings-free mode: the guard travels in Worca's inline `--settings`, and `--setting-sources ""` did not drop it.

What it does not show: an agent with `Bash` or an MCP tool (a confined agent is offered neither, the hook refuses both, and a run whose agent declares one is refused at its start; `test/read-scope-guard.test.mjs`, `test/read-scope-start.test.mjs`), and Linux paths such as `/proc`, which the unit tests cover as paths and this run, made on macOS, did not exercise. The `core-user` row ran from a sandbox home with no user settings of its own.

How a review gets it: the Confined guardrail set (`--guardrails confined`, [pr-review.md](pr-review.md#keep-the-agents-reading-inside-the-run)).

## Today's default

Today's pipeline spawn passes `--setting-sources project`, so a checkout's committed project settings, hooks, `.mcp.json`, agents, commands, `CLAUDE.md`, rules and skills load (every `baseline` column above but the local hook). Hooks in `.claude/settings.local.json` do not: `project` never reads the `local` source, which is why the probe's control adds `local`.

Trap in `buildClaudeArgs` (`src/core/engines/claude.mjs`): an empty `settingSources` list drops the flag, so every source loads. An empty list does not mean "no settings". Passing the flag with an empty value (`--setting-sources ""`) is what isolates; core emits it when `noSettingSources` is `true`, which a settings-free run sets (the `core-empty` row).
