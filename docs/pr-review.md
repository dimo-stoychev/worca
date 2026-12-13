# PR review

The PR review plugin reviews pull requests. It is a Labs feature behind the `prReview` flag, and it is in progress.

## Use your own review workflow

With the `prReview` flag on, a "review" rule in [Git event automations](git-automations.md) can name a workflow. Set it in the Add rule form, or with `PATCH /api/automations/rules/:id { workflowId }`. The rule then runs that workflow on the PR's head.

- The workflow must leave an `impl-review` verdict, the same one the ready-made "PR → review" writes.
- Without a workflow, or with the flag off, the ready-made "PR → review" runs.
- An unknown workflow id is refused when the rule is saved. If it goes unknown later, the event fails at start with "start-refused".

The proof of this behaviour is in [pr-review-proof.md](pr-review-proof.md).
