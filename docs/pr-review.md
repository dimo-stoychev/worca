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

## Answers to the review

A review rule can answer the people who reply to it. In [Git event automations](git-automations.md):

1. Turn **Re-run on comments** on for the review rule.
2. Pick the reply workflow: `wfp_pr-review_reply` from the plugin, or a copy of it. It is stored as the rule's
   `replyWorkflowId`.

An answer in an inline thread that Worca started runs that workflow. The agent `prReviewReply` reads the thread and the
code, and picks one disposition:

| Disposition | What it does in the PR |
| --- | --- |
| `kept` | Replies in the thread. The point stays open. |
| `withdrawn` | Replies, then resolves the thread on GitHub, or sets the point to Closed on Azure DevOps. |
| `fixed` | Replies, then resolves the thread on GitHub, or sets the point to Fixed on Azure DevOps. |

The `closeThreads` param of the reply script is `true` by default. Set it to `false` to reply only and leave every
thread as it is.

The reply is written through `reply.md`, a template in the criteria folder (the same folder rules as the other
criteria files apply, and the base branch's copy wins). It has three placeholders: `reply` (the agent's text, required),
`disposition` (a fixed one-line sentence for the disposition) and `title` (the point's title).

Only an issue posted inline has a thread. An issue that was folded into the review body is answered by a new review
round, which a conversation comment on the PR queues. The CI trigger does not answer comments.

## The plugin and its gate

The `pr-review` plugin ships a workflow and a gate script. Install it from the Marketplace page's Browse tab, or with
`worca plugin install pr-review`. It needs the `prReview` flag.

It adds the workflow `wfp_pr-review_default`. Open it in the Workflows page and choose "Use as template" to get your
own copy to edit. A review rule in [Git event automations](git-automations.md) can name either one.

### What the gate does

The first step is the script `prReviewGate`. It runs before any model and costs nothing:

1. It diffs the PR against its base and writes the diff to a file for the reviewers.
2. It runs the tripwire checks and the size and question checks from the criteria, before any model sees the code.
3. It applies the skip rules. A PR that only changes docs, matches a skip path, or changes more lines than the limit
   is skipped, and the workflow ends there.
4. It chooses the reviewers: each lens is always on, or only when a changed file matches its paths.
5. It decides whether the change needs a live check, from the paths that changed.

A skipped run posts no review. It writes a short note saying why, and nothing goes to the PR.

The gate has three params:

| Param | Default | Meaning |
| --- | --- | --- |
| `base` | blank | The base ref to diff against. Blank reads it from the task. |
| `criteriaDir` | `.worca/pr-review` | The folder on the base branch that holds the criteria. |
| `maxDiffBytes` | 512000 | The largest diff handed to the reviewers, in bytes. |

### The criteria files

The criteria are three JSON files in `.worca/pr-review/` on the base branch:

- `gate.json`: the skip rules, the size bands, the live-check paths, which reviewers run and when, and the questions
  asked of certain changes.
- `areas.json`: named areas with their paths, and the sensitive paths with the reason each one matters.
- `tripwires.json`: patterns that flag a line in the diff, each with a lens, a severity, paths to skip and the rule it
  breaks.

Each file replaces the plugin's default file as a whole. Nothing is merged line by line. When a file is missing, or is
not valid, the gate uses the plugin's default for that file and records a warning that names the file and the problem.

A PR never changes its own criteria. The gate reads them from the base branch only, so a PR that edits
`.worca/pr-review/` is judged by the old rules, and its edit applies from the next PR on.
