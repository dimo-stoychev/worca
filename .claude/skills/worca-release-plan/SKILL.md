---
name: worca-release-plan
description: Report the status of every PR and issue in a Worca release thread on Discord (e.g. "Proposal: 1.23.1") in one fixed format — merged, the proposal's issues with their fix PRs, the PRs posted later, and what still needs doing — and, with --milestone, put all of them into the GitHub milestone named after the version. Read-only on code: it never bumps, tags or publishes (that is worca-release). Triggers on "release plan", "status of the <version> thread", "what's in 1.23.1", "check this Discord thread", "status of the PRs in <discord link>", "assign the thread to the milestone", "worca-release-plan", or a discord.com/channels/... link with a request for PR status.
---

# Release plan from a Discord thread

The team plans each release in a Discord thread under **discussions**. The
first post proposes the issues; later messages drop PR links. **Every PR
linked in the thread is meant for the release.** This skill turns the thread
into one status report, always in the same form, and can put everything into
the release milestone.

**Usage**

- `/worca-release-plan <discord thread link>` — the report only
- `/worca-release-plan <link> --milestone` — the report, then put every
  PR and issue from the thread into the milestone named after the version
- `/worca-release-plan <link> --milestone 1.24.0` — the same, with the
  milestone name given outright

No link → ask for it. The repo is `worca-org/worca` unless the thread links
another one.

Scripts live next to this file in `scripts/`. Run them from the repo root:
`node .claude/skills/worca-release-plan/scripts/<name>`.

## Step 1 — Read the thread (Chrome)

Discord is only reachable through the user's Chrome. Load the Chrome tools
in one ToolSearch call: `tabs_context_mcp`, `tabs_create_mcp`, `navigate`,
`javascript_tool`, `computer`, `tabs_close_mcp`.

1. `tabs_context_mcp`, then open the link in a **new** tab.
2. Wait about 2 s, then run the whole of `scripts/collect-thread.js` with
   `javascript_tool` (read the file and paste it as `text`). It scrolls the
   thread top to bottom and returns `{title, messages, chunks, links}`.
   - `NO_MESSAGES` → take a screenshot. Not logged in, or the page is still
     loading: wait and retry once, then ask the user.
3. Read the text with `window.__wrp.chunks[0]`, `[1]`, … — one per call,
   several calls in one message. The tool cuts results near 1,000
   characters, so never ask for more than one chunk per call.
4. Close the tab.

What to take from the text:

- **The version**: the first `X.Y.Z` in the thread title. If the user named
  a different version than the thread's (asked for 1.23.0, thread says
  1.23.1), say so in the report's first line.
- **The proposal**: the first post's list of issues, each with its one-line
  description, and any PR named next to it.
- **Later posts**: who posted which PRs, and the words around them
  ("ready to merge", "in progress", "merged", "for 1.24.0").
- **Every number**: `links` in the summary lists every PR and issue link
  (`pr#N`, `issue#N`; another repo appears as `owner/repo pr#N`). Add any
  `#N` written in the text without a link.

Messages are in Bulgarian and English. Report in English.

A message that says a PR should **not** be in this release ("за 1.24.0",
"let's wait") takes that PR out. Say so under *What still needs doing*.

## Step 2 — Status from GitHub

```bash
node .claude/skills/worca-release-plan/scripts/status.mjs <every number>
```

Pass PRs and issues together; GitHub sorts them out. For each issue it also
finds the PR that closes or references it (`inThread: false` marks a PR found
this way, not posted in the thread). Fields per PR: `state` (OPEN, DRAFT,
MERGED, CLOSED), `mergedAt`, `conflicts`, `reviewDecision`, `reviews`,
`checks` (latest run of each check only; `failing` names them),
`closesIssues`, `milestone`. Per issue: `state`, `assignees`, `prs`,
`milestone`.

## Step 3 — The report

Always this form, in this order. Tables, no prose between them.

**Heading line.** One or two sentences: the thread title, what the release is
meant to be (from the first post: "fix-only", "features for …"), and any
version mismatch with what the user asked.

**Merged** — every merged PR from the thread, or found through an issue:

| PR | What | Merged |
|---|---|---|

Date as "Dec 14".

**<Author>'s proposal** — one row per issue in the first post, in its order:

| Issue | Fix | PR | Status |
|---|---|---|---|

- *Fix*: the proposal's own one-line wording.
- *PR*: the thread's PR, else one found by `status.mjs`; "none" if neither.
- *Status*: see the wording rules below. A PR also merged appears here as
  "Merged Dec 14", not only under Merged.
- PRs posted in the thread with no issue that clearly belong to the fix list
  get a row with Issue "(no issue)".

Then a one-line note if a later post said a group of these was "ready to
merge" and they are still open.

**PRs posted later** — one table per message that posts several PRs
("The six PRs you posted this morning", "Emil's five fixes"), titled by who
and when:

| PR | What | Status |
|---|---|---|

Skip a PR that already appears in the proposal table. A single PR posted on
its own goes into the table it fits best, or a small "Other PRs" table.

Then one line: what "open" means here (GitHub reports them as blocked: no
approving review yet, plus any requested changes).

**What still needs doing** — bullets, most blocking first:

- merge conflicts (name the PR it probably conflicts with, if a merged PR
  touched the same thing)
- changes requested
- drafts, and what they wait on (often "testing on Windows")
- issues with no PR
- failing checks, by name ("Linked issue" → the description needs an issue
  reference such as `Closes #N`)
- open PRs with no review at all, when many are waiting
- anything that does not fit the release's stated scope — features in a
  fix-only release — as a decision for the user, not a verdict

### Status wording

| GitHub says | Write |
|---|---|
| OPEN, no review, checks green | Open. CI green, no reviews |
| OPEN, `conflicts: true` | Open. **Merge conflict** |
| `reviewDecision: CHANGES_REQUESTED` | Open. **Changes requested** |
| `reviewDecision: APPROVED`, green, no conflict | **Approved**, ready to merge |
| DRAFT | **Draft** (+ what the body says it waits for); PR cell `#N (draft)` |
| checks failing | CI red: <check names> |
| checks pending | CI running |
| MERGED | Merged <date> |
| CLOSED (not merged) | Closed without merging |
| issue with no PR | none — and Status "No PR found" |

**Drafts are always marked, in every table they appear in:** the PR cell
reads `#1681 (draft)` and the Status cell starts with **Draft**, before
anything else ("**Draft**, merge conflict, needs testing on Windows"). A
draft is never described as "ready".

Combine with ", " when several apply. Never write "BLOCKED" or "DIRTY":
translate them. Write the product name as Worca.

## Step 4 — Milestone (only with `--milestone`)

**Name.** The version only: `1.23.1`. Take it from the flag, else from the
thread title. No `X.Y.Z` in the title and none given → ask the user
(AskUserQuestion), and stop until they answer.

**Scope.** Every PR in the thread, merged ones included, every PR found
through a proposed issue, and every issue in the thread. Leave out only what
the thread itself moved to another release (see Step 1).

1. Plan first — this changes nothing:
   ```bash
   node .claude/skills/worca-release-plan/scripts/milestone.mjs --title <V> <numbers>
   ```
2. `exists: false` → ask once: "Milestone `<V>` doesn't exist on
   worca-org/worca. Create it?" Yes → run again with `--create --apply`.
   No → stop and report the plan only.
3. `exists: true` → run again with `--apply`.
4. Items with `other:<milestone>` are never moved. List them and ask the user
   whether to move each one; move only those they name
   (`gh api -X PATCH repos/worca-org/worca/issues/<N> -F milestone=<number>`).

Add a **Milestone `<V>`** section at the end of the report:

| | PRs | Issues |
|---|---|---|
| Assigned now | #… | #… |
| Already there | #… | #… |
| In another milestone (not moved) | #… (1.24.0) | |

Plus the milestone's link, and "created" if it was.

## Don'ts

- Don't post in the Discord thread, react, or change the thread.
- Don't comment on, review, merge or label PRs. The milestone is the only
  thing this skill writes, and only with `--milestone`.
- Don't move an item out of another milestone without the user's yes.
- Don't guess a version: no number in the title means ask.
