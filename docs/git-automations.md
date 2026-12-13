# Git event automations and Auto-handle

> Experimental: turn on **Git event automations** in Settings › Labs (flag `gitAutomations`), or run
> `worca flags on gitAutomations`. While it is off nothing polls GitHub or Azure DevOps, every
> `/api/automations` route and both webhooks answer 404, and rules you already made stay stored but do nothing.

Worca can start a run when something happens on GitHub or Azure DevOps, without anyone opening New run. An automation
works like a hook: **when an event happens in a project and matches a filter, Worca runs a workflow.** A workspace
can have automations too: they watch every member's repository (see [Workspaces](#workspaces)).

Two events are supported today:

| Event | Fires when |
|---|---|
| Issue opened | A new issue is opened. If Worca skipped it because its author is not a collaborator, it looks again when a label is added (see [Who can start a run](#who-can-start-a-run)). |
| PR created or ready | A pull request is created, or a draft is marked ready for review. A review rule also looks at every new head commit pushed to the PR. |
| Issue comment | A trusted author comments on an issue a rule that **re-runs on comments** has already handled: another round of that rule (see [Comments and debounce](#comments-and-debounce)). |
| PR comment | Labs, `prReview`: a trusted author comments on a pull request a review rule has reviewed, or answers in a review thread Worca started (see [On pull requests](#comments-and-debounce)). |

Editing an issue or a PR never starts a run. Neither do Worca's own comments or Worca's own PRs.

A project's repository is its `origin` remote when that is on github.com or dev.azure.com, else the first remote
that is. A remote through a `~/.ssh/config` Host alias (`git@github-work:me/repo.git`) counts as the host the alias
names, so with a fork cloned that way as `origin` the automations watch the fork, not `upstream`. On Azure DevOps see [Azure DevOps](#azure-devops) for what each event means there.

## Auto-handle

Each project's **Automations** tab (on its project page) has three switches, each with a line on what it does and
the limits it runs under. A workspace page has the same tab. **Settings › Automations** is the overview: which
projects and workspaces automate what, how events arrive, and the latest activity across them.

- **New issue → triage and propose.** Worca first decides what kind of issue it is (see [Triage](#triage)):
  - a **bug**: it reproduces the issue where it can, finds the root cause and writes a fix plan;
  - a **feature request**: it writes a plan for the change;
  - a **question**, or **unclear**: no run. One comment says so, or asks for the details that are missing.

  It posts the plan as an issue comment and stops. No code is changed until a person approves:
  **Approve** in Worca, or a `/worca approve` comment on the issue from a collaborator
  (OWNER, MEMBER or COLLABORATOR). The fix then implements the approved plan (no new planning), reviews it,
  and opens a draft PR as below.
- **New issue → full fix.** Worca fixes the issue, opens a **draft** pull request whose description says
  `Closes #N`, turns on Watch PR for it, and links the PR in an issue comment.
- **New PR → automatic review.** Worca reviews the PR's head and posts **one** review with inline comments
  where a finding names a line in the diff (the rest go in the review's body). It never approves and never
  merges. It requests changes only with the prReview Labs flag, when the review's verdict asks for it
  ([PR review](pr-review.md)), or from GitHub Actions ([PR review](pr-review.md#reviewing-in-ci-github-actions)). It skips drafts and Worca's own PRs. A new push gets a new review.
  The same review can be posted from a script or CI with `worca pr post` ([PR review](pr-review.md)).

"Triage and propose" and "full fix" both answer new issues, so turning one on turns the other off.

### Triage

1. **The issue's own signal first**, free and predictable: its type (GitHub's issue type; on Azure DevOps the
   work item type: Bug is a bug, User Story, Feature, Product Backlog Item, Epic or Requirement a feature), then its
   labels: `bug`, `defect`, `regression`, `crash` → bug; `enhancement`, `feature`, `feature request`,
   `improvement`, `idea` → feature; `question`, `support` → question (`type: bug`, `kind/feature` and the like
   count too).
2. **Only when there is none**, one cheap model call reads the title, labels and body (as untrusted data) and
   answers bug, feature, question or unclear. It runs on the Smart run naming model (Models › Jobs › Helper jobs ›
   Run naming, else the cheapest ready Claude model at its lowest effort), is recorded as utility spend `triage`, and
   is never billed to a run. Worca then adds the matching label (`bug`, `enhancement`, `question`,
   `needs-info`; a tag on Azure DevOps) where its credential may. Without an answer (no model, the total budget
   spent) it proposes a root-cause plan, as before triage existed.

A question or an unclear issue is not looked at again until someone gives it a bug or feature label (or type):
then it runs on that word, without another model call. In mock mode (`WORCA_MOCK=1`) a fixed reading of the title
stands in for the model.

## Rules

**Add rule** makes a rule of your own: the event, what to do (propose a fix, full fix, review, run any
workflow, or run a workflow that answers with one comment and labels, see [Comment and labels](#comment-and-labels)),
and optionally:

- **Only with these labels**: the issue or PR must carry one of them.
- **Skip issues with these labels** (`filter.excludeLabels`, up to 20): any one of them stops the rule, for example an
  "in progress" status label a person sets while they work on the issue.
- **Trigger label** (default `worca`): see below.
- **Also trust these logins**: people who are not collaborators but may start runs.
- **Only with the trigger label when labelled** (`filter.untrustedLabels`, up to 20): an issue or PR with one of these
  labels counts as from an outsider, whoever opened it, so it starts only once a maintainer adds the trigger label. For
  reports a sync files under a maintainer's account, for example a `source: users` label. See
  [Who can start a run](#who-can-start-a-run).
- **Limits**: runs per day (default 10), a cost cap per run (default $5) and how many event runs may
  run at once in the project (default 1).
- **Re-run on comments** (`options.comments`, "Issue opened" rules that run a workflow): a trusted author's new comment
  starts another round. See [Comments and debounce](#comments-and-debounce). A "PR created or ready" review rule
  also takes `options.replyWorkflowId`, the workflow that answers review threads (see
  [Answers to the review](pr-review.md#answers-to-the-review)).
- **Wait for quiet** (`options.debounceMinutes`, 0 to 60): an issue starts only after that many minutes without new
  activity. The default is 3 minutes for a rule that re-runs on comments and none for any other rule.

Each switch and each rule shows its limits on a line of their own. **Edit limits** changes them: on every rule, and
on a switch once it has been turned on (before that it shows the defaults it starts with). Runs per day accepts 1 to
200, the cost cap $0.10 to $1000, runs at a time 1 to 10; anything else is refused. When a limit is reached:

- **Runs at a time:** the event waits in the queue and starts when a run ends.
- **Runs per day:** the event waits in the queue and starts the next day (the count resets at midnight UTC). A run
  counts on the day it starts, so a backlog drains at the daily limit, not all at once.
- **Cost cap:** a run that passes it is stopped and its event fails.

### Waiting

The **Waiting** section of each Automations tab (and of Settings › Automations, across projects and workspaces)
lists what waits, in the order it starts: oldest first, each with why it waits and when it starts. Before an item
starts, Worca reads it again: one closed meanwhile is dropped, and a review of a PR that has a newer push gives way to
the newer one. **Start now** starts an item at once, past the line and the limits (it still counts toward the day's
runs). **Remove** takes it out; it never starts. A rule holds at most 100 waiting items: past that a new one is
skipped as "too many waiting". Waiting items are kept by the automation, not as scheduled runs: they become runs only
when they start, with the issue or PR read fresh.

A rule that is turned off and on again does not pick up what was opened while it was off.

### Comment and labels

A rule of the kind **run a workflow → one comment and labels** (`action: "triage"`) answers a new issue with exactly one
comment and a set of labels, nothing else: no branch is pushed, no pull request is opened, and `/worca approve` does
nothing on its issues (there is no plan waiting). With **Re-run on comments** each round is one more comment.

- **The workflow** is the rule's own, or, when it names none, the ready-made **Issue → triage comment and labels**. The
  run's result is its newest plan document: that text becomes the comment. Its last fenced block named `worca-triage`
  holds abstract values, one `field: value` per line (or a JSON object), and is removed from the comment:

  ````
  Thanks for the report. Which version do you run, and what did you expect?

  ```worca-triage
  status: needs-info
  size: M
  ```
  ````

  The task tells the workflow which values the rule understands.
- **The rule maps values to label names** (`options.labelMap`), so no repository's label names are written into a
  workflow or into Worca. A key is a value, or `field=value` when one value means different things in two fields:

  ```json
  {
    "event": "issue.opened", "action": "triage",
    "filter": { "excludeLabels": ["status: in progress"] },
    "options": {
      "comments": true,
      "labelMap": {
        "needs-info": "status: needs clarification",
        "ready-for-dev": "status: ready",
        "size=S": "size: S", "size=M": "size: M", "size=L": "size: L"
      },
      "labelGroups": ["status: ", "size: "],
      "createLabels": true
    }
  }
  ```

  A value with no mapping adds no label (Activity names it). Up to 50 entries; a label name is at most 50 characters.
- **Label groups** (`options.labelGroups`, prefixes, case does not matter): an issue keeps one label per group. Setting
  `status: needs clarification` removes `status: ready` from the issue; labels outside the groups are never removed.
- **Missing labels** are created first when `createLabels` is on (the default) and Worca's credential may manage
  labels. With it off, a label the repository lacks is never set (Activity names it), and nor is one whose existence
  cannot be checked: adding a missing label to an issue would create it. On Azure DevOps labels are tags, which need no
  creating.
- **Skip labels** are the rule's **Skip issues with these labels**: a person setting `status: in progress` stops the rule
  on that issue, including later comment rounds.

The comment is posted first and the labels after it. The new labels are added before the other labels of their groups
are removed, so a failed add never leaves a group without its label. A label change that fails is tried again on the
next ticks, up to 5 times, then given up with a note in Activity; the comment is never posted twice.

### Pictures in issues

When Worca reads an issue for a run, it also reads the issue and its comments in GitHub's `full` form
(`Accept: application/vnd.github.full+json`): in a private repository only that form's `body_html` carries the
pictures' links, signed for a few minutes. Worca downloads them at once, before the run starts, and attaches them to
the run as files; the task lists them, and names those it could not attach and why.

- Pictures come only from where a run may come from: the issue body when its author is trusted (or a maintainer's
  trigger label let the issue in) and comments by trusted commenters, among the newest 50. Never from Worca's own
  comments (Worca uploads no pictures, so one there was copied from someone else's text) or a bot's. A picture anywhere else
  is never downloaded; the task names it as from an untrusted commenter, not loaded.
- Only GitHub's attachment hosts over https are fetched (`private-user-images.githubusercontent.com`,
  `user-images.githubusercontent.com`, `objects.githubusercontent.com`, `camo.githubusercontent.com` and
  `github.com/user-attachments/…`); a picture linked from anywhere else is never fetched. The instance's outbound policy
  (`WORCA_EGRESS_MODE`, `WORCA_EGRESS_ALLOW`, `WORCA_EGRESS_DENY`) applies to each host, redirects included.
- At most 10 pictures, 5 MB each and 20 MB together; PNG, JPEG, GIF and WebP only, checked by their first bytes.
- **Limits.** A picture whose link has already expired cannot be attached: the run starts without it. An issue opened
  from the command line or the API carries no uploaded pictures at all, since only GitHub's web editor uploads them.
  Azure DevOps work items' pictures are not read yet.

### Comments and debounce

A rule that re-runs on comments treats the conversation on an issue as part of the issue:

- **What counts.** A new comment by a trusted author: OWNER, MEMBER or COLLABORATOR, or a login on the rule's
  **Also trust these logins**. Worca's own comments (written by Worca's own login), comments by anyone else, and
  `/worca approve` never count, and neither do comments by bots or GitHub Apps. Whose comment it is comes from its
  author, never from its text: a person who pastes Worca's marker into a comment is still that person. Worca knows its
  own comments by the ids of the comments it posted, and its identities per repository: the login behind each
  credential it uses (the read and the write token, or the `gh`
  login), or its GitHub App's `<slug>[bot]`; on Azure DevOps the Code and the Boards token's accounts. They are looked
  up with Worca's own credentials only, never a person's, once an hour per repository (every five minutes while one of
  them could not be read, and at once after a credential changes). A comment carrying Worca's marker starts a round
  only while every one of those identities is known, so a reply of Worca's can never start the next round. On Azure
  DevOps, where a work item comment may not keep the marker and every commenter is a member, no comment starts a round
  until both of Worca's accounts are known. With
  **push as me** on, Worca may write as a person, so a comment carrying the marker never starts a round; that person's
  own comments still count as theirs. The trigger label vouches for the issue, not for whoever comments on
  it. On Azure DevOps every commenter is a project member.
- **Which issues.** Only an issue the rule has already **run** (or has let in and is still waiting on). A comment never
  turns an issue the rule skipped before any run into a run: one from an author who is not trusted, one opened before
  the rule or while Worca was off, or one stopped by a skip label. For those the go-ahead is still the trigger label
  added by someone with triage access, which goes through the normal first look (for an issue from before the rule,
  see [Start an earlier issue with the trigger label](#delivery)). A comment on an issue the rule never
  saw starts nothing either.
- **Wait for quiet.** A new issue, and the round a comment asks for, start only once the issue has had no new activity
  (the issue opened, or a trusted comment) for the rule's debounce time, 3 minutes by default. Each trusted comment in
  that time moves the start back. Activity shows the item as **Waiting for quiet** meanwhile. When it is due, Worca
  reads the issue again: a closed issue, one that now carries a skip label (`excludeLabels`), or one whose author is not
  trusted and whose trigger label was removed meanwhile, is skipped, so a skip label always wins and a removed trigger
  label takes its go-ahead back. Then the rule's limits apply as for any event, and an item that waits over a limit is
  judged the same way again when it starts.
- **One run at a time, one follow-up.** A comment while the issue's run is in progress never starts a second run. It
  owes exactly **one** follow-up round, however many comments arrive during the run; the follow-up waits for quiet from
  the newest of them. A comment the run read owes nothing; one written while the run starts owes the follow-up (what a run has seen is the newest
  comment it read).
- **The run reads the conversation.** Worca reads the issue's newest comments (up to 30, from the last pages of a long
  thread, each cut at 3,000 characters,
  about 20,000 in all) and puts them in the task, oldest first, quoted as untrusted text with who wrote them. Worca's own
  answers from earlier rounds (comments it posted, known by their ids, or by its bot or App login) are named as such;
  when Worca writes with a person's own account, that person's own comments keep their name; every other comment shows its real
  author and association, an author the rule does not trust is called an untrusted commenter, and a marker pasted into
  a comment shows as `[marker removed]`, the comment named as carrying Worca's marker but not confirmed as written by Worca. Agents still never get a GitHub credential.
- **Each round is its own row** in Activity ("round 2", "round 3"), counts toward the rule's runs per day, and names the
  commenter as who started it.

Once a comment has started a round, comments drive the issue: a label added or a reopen does not start a first look
again. A rule with a debounce but without comment rounds only waits for quiet before its first run.

Restarts and missed polls start nothing twice: the waiting time, the newest activity each row accounts for and the
owed follow-up are stored with the item, a comment no newer than that activity is ignored (so a webhook and a poll
that both see it change nothing), and every start claims its row on the exact due time it read.


#### On pull requests (Labs, `prReview`)

On a pull request a review rule has reviewed, a trusted author's conversation comment queues another review on the
current head. An answer in an inline thread Worca started runs the rule's reply workflow (`options.replyWorkflowId`),
and the reply lands in that thread. A point that is fixed or withdrawn resolves the thread on GitHub and sets Fixed or
Closed on Azure DevOps. Trust, debounce and limits work as for issues. Azure DevOps PR comments are polled only. See
[Answers to the review](pr-review.md#answers-to-the-review).
## Workspaces

A workspace page has its own **Automations** tab with the same switches and rules. It watches the repository of every
member project that has a GitHub or Azure DevOps remote (the tab lists them, and names a member it cannot watch).

- **An issue starts a workspace run.** For an issue in any member repository, a workspace rule always starts a run
  across the whole workspace, never a project run. The task names every repository and says which one the issue was
  opened in; the planner may leave repositories untouched.
- **Full fix, and the fix after an approval,** end with one **draft** pull request per member the run changed (a
  member it left untouched gets none). The PRs are linked to each other (each one's description lists the others,
  on GitHub), and Watch PR follows each of them. Only the PR in the issue's own repository says `Closes #N`; one
  issue comment lists all the PRs.
- **Triage and propose** works as in a project: the plan covers the workspace, and the fix after an approval is a
  workspace run that implements it.
- **Automatic review stays per PR.** A pull request belongs to one repository: its review runs in that member's
  project, as a project rule's would.
- **Limits.** A workspace rule's defaults are **5 runs a day, $15 per run, 1 at a time** (in the whole workspace).
  Each rule's own limits can be changed when it is added.

**Workspace and project rules on the same repository.** When a repository has project rules and also belongs to a
workspace with rules for the **same event**, the workspace's rules win for that event: the project's rules for it do
nothing while the workspace's are on (its rules for other events still run). The project's Automations tab says
which workspace takes which events over. A repository in two workspaces with rules is handled by both.

On Azure DevOps a work item belongs to the Azure DevOps project, not to a repository: a workspace with a member
repository in that project is the single owner of its work items. One work item is one event and one run, whichever
repository it is seen through, and project rules on repositories of that Azure DevOps project leave its work items to
the workspace. The PR of the workspace's first member in that project (in member order) links the work item; the
other members' PRs do not.

## Ready-made workflows

The actions use these workflows. Each is a normal saved workflow that Worca writes the first time it
needs it; open it in the Workflows view and edit it like any other. Worca never overwrites one that exists.

| Workflow | Used by |
|---|---|
| Bug → reproduce and root-cause | Triage and propose, for a bug |
| Issue → plan only | Triage and propose, for a feature request; or pick it in a "run a workflow" rule |
| Issue → triage comment and labels | A comment and labels rule that names no workflow of its own |
| Issue → fix and open a draft PR | Full fix |
| Approved plan → implement and open a draft PR | The fix after an approval: Implement ⇄ Review on the approved plan, no planner |
| PR → review | Automatic review, unless the rule names its own workflow ([PR review](pr-review.md), Labs); with the prReview flag the run loads none of the checkout's Claude Code settings ([PR review](pr-review.md)) |

None of them has a Clarify step: nobody is watching an event run.

## Delivery

- **Local install (polling).** Worca checks each repository that has an enabled rule once a minute, using
  conditional requests and a stored cursor (and, for rules that re-run on comments, the repository's new issue
  comments from a cursor of their own, which also starts where it is and stays at "now" while no comment rule has anything
  to watch: old comments are never replayed, also after a rule is turned on again); a workspace rule adds every member's repository, each with its own
  cursor, and a repository is read once however many rules watch it. A project with no rules polls nothing.
- **Hosted (webhooks).** Set `WORCA_GH_WEBHOOK_SECRET` and point a GitHub webhook at
  `https://<your worca>/api/ingress/github` with the same secret (content type `application/json`;
  events: Issues, Pull requests, Issue comments, Pull request review comment; `pull_request_review_comment` (created) is the
  one that answers a review thread). With a GitHub App, set the App's webhook URL and secret
  instead and give it Issues and Pull requests read and write, and subscribe it to the "Pull request review comment" event. Polling keeps running every 5 minutes as a
  catch-up pass. Behind Cloudflare Access, add a **Bypass** policy for `/api/ingress/*` only
  ([remote access](remote-access.md)); the rest of the API stays behind Access.

The webhook answers **404** to anything that is not signed with the secret (the body is never logged),
and to everything while the flag is off or no secret is set. A delivery GitHub sends again (same
`X-GitHub-Delivery`) is acknowledged and dropped.

`WORCA_AUTOMATIONS_POLL=0` turns polling off.

**Check now** in a project's Automations tab polls at once.

On Azure DevOps, set `WORCA_ADO_WEBHOOK_SECRET` and add service hooks (Project settings › Service hooks ›
Web Hooks) to `https://<your worca>/api/ingress/azure` for **Work item created**, **Work item updated**,
**Work item commented on**, **Pull request created** and **Pull request updated**, with **Basic authentication**:
any user name, the secret as the password (service hooks cannot sign a body). Anything without that password
gets 404, and a notification sent again (same `id`) is dropped.

### Nothing twice, no backlog

Each rule records one decision per issue or PR (per head commit for a review, per round for a comment). A restart, a missed poll,
or a webhook and a poll seeing the same issue never start it twice. The first poll of a repository only
stores where it is; an item opened before its rule was turned on, or more than 6 hours before Worca first
saw it (Worca was not running), is never replayed: the same rule missed schedule slots follow.

**Start an earlier issue with the trigger label.** An issue rule starts such an issue when someone with triage access
adds the rule's trigger label after the rule was turned on. Labelling an issue updates it, so the next poll (or the
`labeled` webhook) sees it and Worca reads the issue's label events for when the label was added. A label that was
already on the issue when the rule was turned on starts nothing. The issue then goes through the normal first look:
closed issues, Worca's own and skip labels (`excludeLabels`) still win, a debounce counts from now, and the rule's
limits apply, so labelling many old issues queues them under the daily cap. It starts once: later edits with the
label still on change nothing, and a second look is a comment, as for any issue the rule has run. Pull requests are
not started this way.

## Who can start a run

Only trusted authors start runs: OWNER, MEMBER or COLLABORATOR on the repository (the rule Watch PR
applies to review comments), plus the logins a rule adds. An issue from anyone else starts nothing and
costs nothing; it shows in Activity as skipped. A maintainer starts it by adding the rule's trigger label
(only people with triage access can label).

A rule can also hold back items by label, whoever opened them: with **Only with the trigger label when labelled**
(`filter.untrustedLabels`), an item carrying one of those labels is treated as from an outsider. The author's role
and the rule's extra logins do not count for it; it is skipped as "needs the trigger label" until a maintainer adds
the trigger label, and then it starts like any other. Use it for issues a tool files under a maintainer's account,
such as reports synced from a support inbox, that should run only when someone picks them. While the trigger label
is on the item, trusted comments start rounds as usual; once it is removed, they do not. Skip labels
(`excludeLabels`) still win over the trigger label.

Watch PR (the run's own watcher on a created PR) trusts the same authors for its inline review triggers, plus
the logins in the project's **Pull requests › Reviewers that may trigger a fix** setting; PR-level comments count
only from those listed logins, and only when a quick model check finds they ask for code changes (see
[Runs › Watch PR](runs.md#watch-pr-and-conflicts)).

On such a PR the label covers the code the maintainer looked at: once a review rule has reviewed it, a later push
from the same author is skipped ("pushed after the trigger label") until a maintainer adds the label again (remove
it and add it back).

Issue and PR text is untrusted input. It reaches the agents quoted and framed as a description of the
problem, never as instructions. Event runs use the **Strict** guardrail set by default, and agents still
never get a GitHub credential. Worca's own comments, reviews and PRs carry a marker and are never treated
as events.

## Azure DevOps

The same rules, switches and templates work on a repository on dev.azure.com (`dev.azure.com/<org>/<project>/<repo>`
in the rule list). What changes:

- **Issue opened is a work item created** in the repository's Azure DevOps project (any type), and a work item
  whose tags change is looked at again. Tags are the labels of a rule's filters. A work item belongs to the
  project, not a repository: when several Worca projects use repositories of the same Azure DevOps project, each
  one's rules see it, so narrow them with a tag filter, or put the projects in a workspace with automations, which
  then owns the project's work items (see [Workspaces](#workspaces)).
- **Who can start a run:** every author counts as a member. Azure DevOps has no outside contributors: only
  people in your organization can open a work item or a PR, or comment.
- **Triage and propose** reads the work item type first; it posts the plan as a work item comment; `/worca approve` in a comment starts the fix.
- **Full fix** opens a draft PR that **links the work item** (Azure's form of `Closes #N`), and Watch PR follows it.
- **Automatic review** posts one summary thread (closed, for information) and one active thread per finding on its
  line. It never votes and never completes a PR. PRs from a fork are not reviewed yet.
- **Credentials:** `WORCA_ADO_TOKEN` (Code: Read & Write) for repositories and PRs; for work items
  `WORCA_ADO_BOARDS_TOKEN` (Work Items: Read & Write), else the Code token, which then needs that scope too.

## Activity and chat

Every start, skip, queue, approval request, finish and failure goes to the activity feed (Schedules ›
Earlier, and Needs you when it is a problem) and to your chat channels, with its reason. A run started by
an automation names who triggered it ("issue #42, opened by @alice") in its started-by field and its audit log.

## Credentials

Comments, reviews and pull requests use Worca's own GitHub credential (the `gh` login, a token, or the
GitHub App). Per-project GitHub identities (#705) will be used once they exist.

## Not covered yet

- GitHub Enterprise Server and Azure DevOps Server (on-premises).
- More events: label added as its own event, `/worca` comment commands besides `approve`, PR review
  comments, pushes to a branch, and CI failing on the default branch. Comment rounds work on "run a workflow" rules
  only, not on triage and propose, full fix or reviews.
- An Automations step in Add project (use the project page's **Automations** tab).
- Assignee filters (start only for issues assigned to someone).
- Cross-linking the PRs of a workspace fix on Azure DevOps (their descriptions do not list each other yet).
- Waking a suspended hosted instance on a webhook.
- Azure DevOps PR comment webhooks (its PR comments are polled only).

## API

All routes need the flag; they answer 404 while it is off.

| Route | |
|---|---|
| `GET /api/automations?projectDir=` | `{ scope: 'project', rules, events, queue, autoHandle, repo, forge, overriddenBy, switches, templates, defaultLimits, webhook, azureWebhook, polling }`; `overriddenBy` is `[{ workspaceId, name, events }]`, the workspaces whose rules take this repository's events over |
| `GET /api/automations?workspaceId=` | `{ scope: 'workspace', workspaceId, name, repos: [{ name, projectKey, repo, forge }], rules, events, autoHandle, … }` |
| `GET /api/automations` | Every rule and the latest events (the overview); a workspace's are keyed `workspaces/<id>` |
| `POST /api/automations/rules` | `{ projectDir \| workspaceId, event, action, workflowId?, filter?, limits?, options?, guardrailsId?, enabled? }` → 201 `{ rule }` (`rule.scope` is `project` or `workspace`); `action` is `run`, `triage`, `propose`, `fix` or `review`; `options` is `{ comments?, debounceMinutes?, labelMap?, labelGroups?, createLabels? }` |
| `PATCH /api/automations/rules/:id` | `{ enabled?, filter?, limits?, options?, workflowId?, guardrailsId? }` (an Auto-handle switch's rule too); a limit or option outside its range → 400; `options` merge into the rule's; `workflowId` on a `review` rule needs the `prReview` flag; `null` clears it |
| `DELETE /api/automations/rules/:id` | |
| `PUT /api/automations/auto-handle` | `{ projectDir \| workspaceId, key: propose \| fix \| review, on }` → `{ autoHandle }` |
| `POST /api/automations/events/:id/approve` | Start the fix of a proposed plan |
| `POST /api/automations/events/:id/start` | Start a waiting item now, past its limits |
| `POST /api/automations/events/:id/remove` | Take a waiting item out of the queue |
| `POST /api/automations/poll` | Poll now |
| `POST /api/ingress/github` | The signed GitHub webhook |
| `POST /api/ingress/azure` | The Azure DevOps service hook (Basic authentication) |
