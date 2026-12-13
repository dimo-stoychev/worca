# pr-review plugin

Review workflow `wfp_pr-review_default` with a gate script and criteria files. Needs the `prReview` flag.
See [PR review](../../docs/pr-review.md).

## Reply

The workflow `wfp_pr-review_reply` runs the agent `prReviewReply` when someone answers a review thread Worca started.
Its reply goes into that thread, and the thread is resolved when the point is fixed or withdrawn. Setup and the
`reply.md` template are in [Answers to the review](../../docs/pr-review.md#answers-to-the-review).
