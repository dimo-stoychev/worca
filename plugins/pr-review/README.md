# pr-review plugin

Review workflow `wfp_pr-review_default` with a gate script and criteria files. Needs the `prReview` flag.
See [PR review](../../docs/pr-review.md).

## Reply

The workflow `wfp_pr-review_reply` runs the agent `prReviewReply` when someone answers a review thread Worca started.
Its reply goes into that thread, and the thread is resolved when the point is fixed or withdrawn. Setup and the
`reply.md` template are in [Answers to the review](../../docs/pr-review.md#answers-to-the-review).

## CI

The GitHub Actions workflow runs this plugin with the scripts in `ci/`: `review-task.mjs` (builds the task text),
`outcome.mjs` (reads the run's outcome), `export-verdict.mjs` (exports the verdict for the Post job) and
`post-check.mjs` (posts the review and sets the `PR review` check). The Evidence job runs the scripts in
`ci/evidence/` (`run-evidence.mjs` with its config, checks, result format and Chrome driver). Setup is in
[Reviewing in CI](../../docs/pr-review.md#reviewing-in-ci-github-actions); the job is described in
[Browser evidence (CI)](../../docs/pr-review.md#browser-evidence-ci).
