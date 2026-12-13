# PR review

The PR review plugin reviews pull requests. It is a Labs feature behind the `prReview` flag, and it is in progress.

## Use your own review workflow

With the `prReview` flag on, a "review" rule in [Git event automations](git-automations.md) can name a workflow. Set it in the Add rule form, or with `PATCH /api/automations/rules/:id { workflowId }`. The rule then runs that workflow on the PR's head.

- The workflow must leave an `impl-review` verdict, the same one the ready-made "PR → review" writes.
- Without a workflow, or with the flag off, the ready-made "PR → review" runs.
- An unknown workflow id is refused when the rule is saved. If it goes unknown later, the event fails at start with "start-refused".

The proof of this behaviour is in [pr-review-proof.md](pr-review-proof.md).

## Keep the checkout's settings out of the agents

A review runs on code someone else wrote, and a checkout can commit its own Claude Code setup. With this mode on, the run's Claude agents load none of it. It needs the `prReview` flag.

**What it loads and what it does not**

- Not loaded: `.claude/settings.json`, `.claude/settings.local.json`, the servers in `.mcp.json`, `.claude/agents`, `.claude/commands` and the checkout's skills.
- Still applied: Worca's own inline `--settings` (the host guard, the guardrail rules and the memory-usage hook).
- The agent gets no `Skill` tool and no `--plugin-dir`.

**How to turn it on**

- CLI: `--no-checkout-settings`.
- API: `POST /api/run { noCheckoutSettings: true }`.
- Automatically on every review rule run under `prReview`.

**Claude only.** On another engine the run is refused: `This run keeps the checkout's settings out of its agents, which only works on Claude. …`

**What the checkout's own instructions become.** Measured in [pr-review-proof.md](pr-review-proof.md): a checkout's `CLAUDE.md`, its `.claude/rules` and its skills are not read at all. The agent works without the project's instructions, so anything it must know has to be in the prompt. Worca's own memory rules, delivered as project rules, follow the same row: they are not read either.

**Limit.** The mode does not stop an agent's own tools (Bash) from running the checkout's code. That is decided by the reviewer agents' tool lists.

## The verdict and requesting changes

A review verdict may carry two optional fields besides its issues:

```json
{ "verdict": "request_changes", "score": 62, "issues": [ { "severity": "major", "title": "…" } ] }
```

- `verdict`: `comment` or `request_changes`.
- `score`: a number from 0 to 100. It is a summary and never decides the event.

With the `prReview` Labs flag on, a `request_changes` verdict posts the review as a GitHub review with "Request changes", or casts Worca's "Waiting for author" vote on Azure DevOps. When a host refuses it, the review is posted as a comment instead, with a line that says so. With the flag off, the review is always a comment, as before. Worca never approves.

A `request_changes` verdict with no critical or major issue still gets a synthetic major issue, so the workflow that writes the verdict should list the blocking issue itself. On a native install and on hosted Worca this is the blocking signal.

Worca does not lift its own block. A GitHub "Request changes" review or an Azure DevOps "Waiting for author" vote stays after a later clean review of the same PR, until a person dismisses the review or resets the vote.

## Posting a verdict from anywhere: worca pr post

```
worca pr post --pr <url> --run <id> [--head <sha>] [--dry-run] [--json]
worca pr post --pr <url> --verdict <file> [--head <sha>] [--dry-run] [--json]
worca pr post --verdict <file> --dry-run [--json]
```

It posts a run's verdict, or a verdict file, as a review on a GitHub or Azure DevOps pull request, from a script or CI. It uses the same poster as the automation rule: inline comments where a finding names a line, the fold into the review body when the host answers 422, and request changes with its fallback to a comment. It needs the `prReview` flag; with it off the command refuses and posts nothing.

`--dry-run` is the silent mode: it checks the verdict and prints what would be posted, and posts nothing. Run it before anything is posted. The options, the limits on the verdict file, the tokens and the exit codes are in [the CLI guide](cli.md).
