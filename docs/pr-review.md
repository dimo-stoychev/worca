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
