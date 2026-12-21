# Runs

A run takes your task through a workflow of agents and ends with work on its own branch. This page covers how
Worca picks the workflow, what the Default workflow does, and what a run gives you while it runs and after it
ends.

## Auto: Worca picks the workflow

You don't have to choose a workflow yourself. **Auto** is first in the New run **Workflow** picker and is
selected by default (`--workflow auto` on the CLI).

One model call reads the task text, any attached files and a small offline fingerprint of the repository. It may
also take a brief read-only look at the checkout. It then classifies the task: a free-form prompt, a partial plan
or a complete plan, how large the change is, and signals such as a big web UI feature.

Auto knows each agent only by its metadata and the front matter of its agent file, never its full instructions.
From those it assembles a workflow that fits the task. If a saved workflow already has exactly that shape, Auto
reuses it. Otherwise the proposal is saved as a new workflow once it's accepted.

With **Human in the loop** on (the default), you see the proposal first. You can **Accept & run**, **Revise** it in
plain text (Advanced and up), or **Cancel run**.

Turn the switch off (`--no-human`) and the proposal is accepted as it is, with no clarify step and no agent
questions. The run still pauses when a loop runs out of cycles, on a recovery prompt, at a cost cap or on an error.

To skip all of this, pick a saved workflow instead. Auto works for workspace runs too.

## The Default workflow

The built-in **Default** workflow hands your task to five agents:

1. **Clarify** asks before it assumes. It turns hidden decisions into up to 8 multiple-choice questions, each with
   2–4 options, free text and sometimes a recommended pick. When the task is clear, it asks nothing. The planner
   records your answers in the plan's `## Clarifications (Q&A)` section, so every later step sees them.
2. **Plan** explores the codebase and writes a design-level implementation plan: contracts (files, signatures, data
   and error shapes), invariants, the acceptance mapping and the test list, without full code bodies.
3. **Refine Plan** checks the plan against the real code in one read-only pass (no replay, no test runs) and writes
   `-v2`, at most 1.3× the size of the input.
4. **Implementation** follows the plan's contracts using TDD (red-green-refactor) and writes the code itself. It
   doesn't deviate from the plan, and records any deviation it is forced into.
5. **Review Implementation** reviews the git diff against the plan's contracts and invariants, and runs an
   adversarial pass (races, refusal paths, partial writes, trust boundaries) with severity floors. Blocking findings
   go back to the implementer, and the two loop until the review is clean.

The built-in **Lean** workflow skips Refine: Clarify → Plan → Implementation → Review, with one fix pass.

Refine runs once and continues with whatever it leaves open. The review loop has a cycle cap: 3 by default, and you
can change it per loop. When it reaches its cap with blocking findings left, the run pauses and lists the open issues. You choose **I approve another cycle**, or **Don't approve
another cycle and continue** with what you have.

Only `critical` and `major` findings block. `minor` findings and suggestions never do. When the run finishes, its
work is committed to its own `worca-cc/…` branch, ready for **Create PR**.

A review can also end the run by itself. When the plan told the run to stop under a condition and the reviewer finds
that condition met, its verdict carries an optional `stopped` field with a reason. The run then ends **stopped**
(not done): no fix cycle runs, whatever else the verdict lists, and the reason shows on the run page, the Chat run
card, the Runs list row (hover its status line) and the run sequence it belongs to, and `worca runs ID`. Up to 2000
characters of the reason are kept; text shows up to 500, and the tooltips on the run page, the Chat run card and the
Runs list show it all.

![A live run, "Webhooks for deal stage changes", waiting at its Clarify step under Needs you: two questions from Clarify, the first with lettered options, a Recommended pick and a field to type your own answer](screenshots/clarify.png)

## A run's record

Every finished run keeps its full record, with one tab for each part:

- **Overview**: time and cost, and, once the run is done, how many files changed, in its Progress card, which ends with
  the row that needs you: the one thing the run needs from you, most urgent first (a question, kept work, a cost pause,
  a failure, a pull request's conflicts or stopped watch, Away mode's answers, a warning), with the button that does
  it. The others show once it clears. Beside **Where the work is** (the branch, the pull request and where the work
  lands, every stop shown; before a pull request opens its stop says what the run's PR policy does, "Not opened by
  this run · Worca default"), **Now** says what runs, one row per task or step with its time and model, and once the
  run finished its work **Result** gives the review's verdict, the tasks done, the files changed and the artifacts,
  each a way into its tab. The **Details** strip holds the group, where the agents ran
  (Sandbox), what it reran and, at Expert, its worktree (the line under the run's title names its project and when it
  started); the findings, the Perspective checklists and the skills follow, each in its own card.
  Under the run's state line sits the **tag line**: the tag button ("Add tags", or just the tag icon once the run has tags), then the run's tags with a key (`client:acme`), a dashed slot for each mandatory key it still lacks, and its free tags. Click the button, or a dashed slot, to set tags: each key takes one value and every change applies at once. The **Live
  workflow** card ends it (**Workflow** once the run ended): the run's workflow graph, with a switch to show or hide it
  that is remembered for every run.
- **Task**: the task the run was started with. A run given a plan shows it first: the plan file's name, where it came
  from (*from* the run that wrote it, linked; *in the project*; *pasted*; or *from a run that no longer exists*), and
  **Open the plan**, which opens the run's own copy. A run given only a plan shows no prompt.
- **Diff**: every changed file with its +/− and patch. It takes line comments ([Diff comments](diff-comments.md)).
- **Artifacts**: the plans, reviews and other files the steps wrote.
- **Memory**, on a run that changed memory: one row for each note it wrote, removed, or left waiting for approval
  (a run in a sandbox), per step, with the agent that wrote it. A row opens the note in its Memory view; the row of
  a removed note or of a failed write opens nothing. A write the store refused or that failed is listed too, its
  "refused" or "failed" in red, with the reason on hover. A live run shows the tab as soon as its first note is stored.
- **Actions**.
- **Workflow**: the graph as it ran. At Expert it adds time and cost per step.
- **Q&A**: the clarify answers and any questions asked mid-run. While a live run's questions wait, the tab counts them
  in amber.
- **Logs**, and **Agents** at Expert.

Overview, Task, Diff, Workflow and Q&A show in Simple mode. Artifacts, Memory and Actions start at Advanced; Logs and Agents at Expert (a live run's page
shows Logs at Advanced). See [UI levels](ui-levels.md).

A run in a Folder project works on a copy of the folder. Instead of **Diff** and **Actions** it has **Changes**, at
every level, listing each file it added, updated or deleted. You land the work with **Apply to folder** or drop it
with **Discard**. Files that changed in the folder since the run started are skipped, and the dialog lists them.

A run with **No project** works in its own folder. It opens on **Artifacts** at every level and has no **Diff**,
**Changes** or **Actions**.

With [Workflow tests](workflow-tests.md) on (Labs), a run of one of your saved workflows uses the version marked in use, when there is
one, and records which version it used. The tries of a test are not runs you see here: they never appear in
the Runs list.

![A finished run, "CSV export for contacts", on its Diff tab: 4 files changed (+36 −0) in a file tree beside the highlighted patch of src/routes/contacts.js, with the run's worca-cc/ branch, its time and cost, and the Create PR and Publish branch buttons](screenshots/run-detail.png)

## Build from a plan

A run can be given a plan that already exists, and it builds that plan as written: its agents are told not to plan
again. The plan is one of three things:

- **a file another run left**: `{ "artifact": { "run": "<8-character run id>", "path": "<the file's path in that run>" } }`.
  The run must be of the same project or workspace, must have ended (done, stopped or in error), and must not be
  archived. `"files": ["<name>", …]` adds up to 8 of that run's attached files to the new run.
- **a file in the project**: `{ "file": "plans/billing-page.md" }`, read from the project's folder when the run starts
  (in a workspace, `"<projectKey>:plans/billing-page.md"`). It must be a plain file inside the project: no absolute
  path, no `..`, no link out of the project.
- **the text itself**: `{ "text": "# Billing page\n…" }`.

At most 524,288 characters. Over the API it is the `plan` field of `POST /api/run`, beside or instead of `prompt`:

```json
{ "projectDir": "/code/shop", "workflowId": "wf_auto",
  "plan": { "artifact": { "run": "3f9a1c2e", "path": "p1t1-plan.md" }, "files": ["team-accounts.fig"] } }
```

- The plan is read once and copied into the run as one of its attached files, `worca-plan-<first 8 of its sha256>.md`.
  Archiving the run it came from, or editing the file, changes nothing for a run that already has its copy. A start
  refused after the plan was read leaves no copy behind.
- With no `prompt`, the run's title is the plan's first line (its heading), and the title is kept.
- The workflow must take a plan: **Auto** does, and builds it as written without planning again, and so does a
  workflow whose Task step seeds the plan store. A workflow that writes its own plan, such as Default, refuses with
  `"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.`
- A plan goes with `prompt` or `promptMarkdown`, never with `source` or a tracker task. A run with no project takes
  a plan as text only.
- A scheduled run or a run after another reads and copies the plan when it is queued, and builds that copy when it
  starts ([Scheduled runs](scheduled-runs.md#what-is-stored-and-what-is-read-at-start)). A plan cannot repeat on a
  schedule.

On **New run**, pick **Plan** as the task source (Advanced, beside Prompt and Markdown). Then say where the plan is:

- **From a run**: type the run's 8-character id, pick its file (its `.md` files are listed), and tick the files that
  go with the plan among the ones attached to that run (**Goes with the plan**).
- **From the project**: the file's path in the project, such as `plans/billing-page.md`.
- **Paste**: the plan itself.

Under all three, **Request (optional)** is anything to add to the plan, such as what to leave out; it is sent as the
run's prompt. Start stays off, with the reason under the workflow picker, while the workflow writes its own plan, and
a wrong run id, a path outside the project or an empty plan stops Start with the reason. Attached Requirements are still
sent beside a plan; the run's title is then the plan's own title, not one made from them. A plan handed to the form
(a Rerun, a chat card) keeps the Plan source on screen at every level, and its request stays in the Request field.

## Rerun a finished run

Open **⋯ › Rerun** on a run that is done, stopped or in error (an archived one too). **New run** opens filled in from
that run: its task and title, project or workspace, workflow, engine, guardrails, agent picks, Away mark, tags and the
files you attached. Nothing is created until you start it, so you can change anything first, and leaving the form
creates no run. The run you started from is never touched and never lists its reruns.

The new run's page has a **Rerun of …** row that links to the run it was copied from. If that run was deleted, the row
says so in plain text. A rerun of a rerun links to the run it was opened from, not the first one. A rerun you schedule
once keeps the link when it starts later; the runs of a repeating schedule are not linked. If the earlier run is
removed before you press **Start**, the form says so and keeps everything you filled in; press **Start** again to start
it as a new run, without the link.

On a run that is still going, paused or interrupted, **Rerun** is greyed with the reason; use **Resume** to continue
those.

A run given a plan reruns with it. When its source still reads the same (the same file in the project, or the same
file of the run that wrote it), the rerun is given that source again. When the source changed or is gone, the form gets
the copy the earlier run was given, as pasted text, and says so: *The plan's source has changed or is gone: this run
gets the copy the earlier run was given.* When the copy is gone too, the form says *The earlier run's plan is gone.
Choose a plan before you start.* The run's request stays beside the plan, and the copy is not listed among its files.

What a rerun does not copy:

- The **feature branch** is not kept, so the form suggests a fresh one.
- Only the plain task text is copied, not a Markdown handoff or where the task came from.
- A run from before Worca kept run setups, a CLI start or a scan has no recorded settings: the form fills in the task
  and files, restores the run's workflow and guardrail set when they still exist, and says that the other settings are
  defaults.
- Files attached to a run that was **archived before** this feature cannot be recovered: Archive removes them, and the
  names were not kept. Later runs keep the names, so the form lists each file that is gone and starts without it.

If a model, workflow or guardrail set of the earlier run no longer exists, or its project is gone, the form names it and
holds Start until you use **Reset to default** or pick another project.

## Running, pausing and shipping

### A deterministic engine

A scheduler walks the workflow graph and decides what runs next. Agents do the creative work, but they never decide
the control flow. Every step, verdict, cost and artifact is recorded. More in [Architecture](ARCHITECTURE.md).

### Pause and resume, even across restarts

**Pause** parks a run, and so does a cost cap or a failing step. Only **Stop** ends one.

**Resume** picks the paused Claude sessions back up (`claude --resume`) in the same worktree, including any agent
work that wasn't committed yet. **Resume at…** schedules the resume instead: at a time, or after another run ends,
so paused runs can resume one after another.

A resume doesn't redo finished work. A task that already finished in the earlier attempt is not run again, and the
run's log says so. If its edits were taken away while the run was paused (a `git checkout .`, `git reset --hard` or
`git stash` in the worktree), the task runs again. A file you changed to something new yourself is left as you made it.

Paused runs survive a server restart. A run that was cut off mid-step comes back as *Interrupted*, and you can
resume it from its last clean point. A step that loses the network waits for it and retries by itself, and a run
parked by an outage resumes once the network is back.

### When an agent goes quiet

A step that produces no output for 5 hours is stopped as idle, and you can change that limit per step or per
workflow (`idleLimitMinutes` in a step's config or in the workflow's `limits`; `WORCA_NODE_IDLE_LIMIT_MIN` sets the default for steps that set none). The limit no longer stops an agent that is busy: one waiting on a long job it started, such as a full test
suite or a build, gets another window as long as that job is still working. An agent that is waiting on nothing, or a
job that is stuck, is stopped as before.

### Isolated worktrees

Each run works in its own git worktree on its own `worca-cc/…` branch. Agents never edit your checkout, and runs side
by side don't collide. When a run ends, its work is committed to that branch and the worktree is removed. The branch
stays. A run that changed no file in the project leaves no branch behind. A worktree isolates changes, not the host:
natively, agents run as your user and can reach whatever you can (see [Guardrails](guardrails.md)).

A run whose agent steps all say `"writesProject": false` in their sidecars, and that has no script step, commits
nothing and opens no pull request. If a file in the project changed anyway, it is left uncommitted in the kept
checkout and the run's Log names it. The run's page then reads "Needs you · the changes were left uncommitted: this
run's steps do not change the project", with **Discard** and **Apply to branch**. Discard drops the files and the
branch; Apply to branch commits them onto it.

If agents read or wrote files outside the run's checkout, the row that needs you says so when nothing more urgent does, such as
"3 steps touched 4 files outside the checkout". It is information, not an error. Click **Details** to see the paths
grouped by step. Its icon turns amber when a path belongs to another run or session.

### Run on the source branch

Sometimes you want the result on your own branch, not a new one. Turn on **Run on the source branch** under the
feature branch (or pass `--on-source-branch`). The run still works on a hidden branch while it runs. When it
finishes `done`, Worca fast-forwards your source branch onto the result and deletes the hidden branch. The run's
page then offers **Push <source>** instead of a pull request.

Before a run starts, Worca can bring the source branch up to date with the remote ([Sync before run](sync-before-run.md)).

Worca only ever fast-forwards. If the source branch moved in the meantime, its checkout has uncommitted changes, or
the run didn't finish, the work stays on its own branch, and you get the commands to merge it yourself.

### Chat runs: source branch

A run proposed in a chat starts from the branch the chat names. When it names none, the project's setting **Chat runs:
source branch** decides. Set it per project, on the project page under **Settings › Chat** (shown in every interface
mode, Simple included). You can also pick it in **Add project**, for a project that uses git. It has four options:

- **Auto (HEAD)** (the default): the run starts from the branch the project has checked out. The card names it, for
  example "Auto (HEAD): feat/x", and Start is available at once.
- **Chat asks me**: the chat asks you which branch to use before it proposes the run. A Start of a card with no
  branch from Discord, Slack or Telegram is answered in the conversation ("Which branch should this run start
  from?"): reply with the branch name and the chat proposes the run again.
- **Chat decides**: the chat may pick a branch from the conversation itself. With nothing to go on it names none and
  the run starts from Auto (HEAD). It never refuses and never asks.
- **Fixed branch**: the run starts from the branch you pick next to the option (a local branch, or one that is only on
  the remote). If that branch no longer exists, Start (and the chat's proposal) is refused with a message that names
  the branch and points at this setting; nothing falls back silently.

A branch the chat names, or you pick on the card, always wins over the setting, and so does **Run after** starting
from the previous run's branch. Projects that never chose a value now start from the checked-out branch (they used to
ask on the card), and a stored "Ask me on the card" now reads as **Chat asks me**.

Folder projects, folders that are not git repositories, and machines without git never need a branch. Worca checks
the setting again when you start or schedule the card, so a card proposed earlier follows the setting as it is now. A
scheduled card keeps the fixed branch it had when it was scheduled.

### Following runs live

**Runs** in the sidebar lists every run, live and finished. Its **View** menu shows All, Needs you, Running,
Waiting, Finished, **Ready to ship** (finished, no PR yet) or Archived, and groups runs by project or by date. More in [The Runs list](runs-list.md).

A live run's page shows its state and current step, the time ticking, its cost and the files it changed. Its Overview leads with a one-line status bar: one stop per workflow step, the step it is on, work sent back, and the task cells of a step that fans out. The
**Workflow** tab shows the running step inside its graph, and so does the Overview's **Live workflow** card: the whole graph, or on a narrow screen the running step alone, with the steps before and after it. **Diff** shows the worktree's changes so far. **Open in <Editor>** is at the top right (edits you make there go into the run). Each file's head, on live and finished runs, has an icon that opens the file at its first changed line; on a finished run that is not checked out, that one click checks it out first (see [Actions](actions.md#built-ins)). **Logs**
streams every step with search, and at Expert you can filter by source, level, step and cycle. A **Thinking** row holds the model's reasoning as its harness reports it (on Claude Code, a summary); it opens to the full text. The reasoning is kept with the run's log (`live-log.ndjson`), with secrets redacted like other model text, so anyone who can open the run's Logs can read it and it stays as long as the run does.

The top bar's **Activity** pill counts what needs you and what is running. To hear about it outside the tab, turn
on Settings › General › **Alerts** for desktop notifications and a tab badge when a run waits for you.

**Archived runs** (Advanced) lists deleted runs and lets you restore them.

#### Run time

A run's page shows its time as the **Time** numeral at the top of its Overview, ticking while the run works. This is the run clock: one second per
real second, with parallel steps counted once. The clock stands still while the run waits for you (a question, an
approval or a recovery prompt) and while it is paused, and it stops for good when the run ends. So a run that sat on
**Waiting for you** overnight doesn't show the night.

A run saved before Worca kept the clock shows its summed step time as its time.

### One-click pull requests

A finished run's page offers **Create PR**. In the dialog you can edit the title, write the description or
**Generate** it, open the PR as a draft and turn on watching. Settings › Runs › **Pull requests** can draft the
description as soon as the dialog opens.

The generated description covers what the PR will show: the run's branch against the branch picked in **Into**, read
fresh from that remote, with the messages of the commits it carries. So a run started from a feature branch and shipped
into `main` describes the earlier work on that branch too, each run and each commit of yours. A change too large to
read whole is described from those commit messages and a summary of the changed folders. If you pick another target, a
draft you have not edited is written again for it; your own words and an edited draft stay. When the target cannot be
read, the draft covers the run's own changes.

If the project has a pull request template, Generate fills it in instead of writing Summary, Changes and Testing.
Worca reads the template from git, first at the base remote's default branch, where GitHub and Azure DevOps read it
too. When that branch is not known or has no template, it tries the PR's base branch (the run's source branch when
none is picked): the base remote's copy, then `origin`'s, then your local branch. Only when none of these exists does
it use the run's own branch, then the checked-out HEAD, so a removed worktree does not matter: a template the run
added on its own branch is not used while a base branch exists. On GitHub it looks for
`.github/pull_request_template.md`, then `pull_request_template.md` in the root, then `docs/pull_request_template.md`.
On Azure DevOps it looks for `pull_request_template.md` or `.txt` in `.azuredevops/`, `.vsts/`, `docs/` and the root.
File names are matched without regard to case. A `PULL_REQUEST_TEMPLATE/` folder of several templates is not used, and
Bitbucket has no template file, so both keep the default sections. A template that is a symbolic link, or holds NUL
bytes (UTF-16, for example), is not used. When Worca cannot read the template (a project it cloned whose host refuses
the credential, for example), the draft keeps the default sections. A checklist box is checked only when the run
proves it, such as the base branch it names or docs the diff changes. Boxes it cannot verify, such as a full test run
or secrets, stay unchecked, so review them before you create the PR. Fixed text such as contributor terms stays as
written. Worca checks the draft against the template afterwards. A dropped section comes back. The checklist keeps the
template's items, in its order and under its labels, with the draft's ticks: an invented item is removed, and a note
written after an item stays. Fixed text the draft kept, such as contributor terms, is restored word for word unless
the model added words to it. Headings match without the template's comments, punctuation or emphasis, and nothing
inside an HTML comment or a code block of the template counts. On Azure DevOps, when the checked draft is longer than
4,000 characters, the model's own draft is used if it fits. On GitHub, a run started from an issue fills the
template's `Closes #` line with that issue. Otherwise the empty line is dropped, and Worca adds its own `Closes` or
`Refs` line when you create the PR. Workspace runs keep the default sections. Only the first 8,000 characters of a
template are used; a comment or code block cut there is left out.

Worca then pushes the branch and opens the PR. On GitHub it uses the GitHub CLI (`gh`). On
[Azure DevOps](azure-devops.md) it uses a personal access token, and on [Bitbucket Cloud](bitbucket.md) an access
or API token. A run started from a GitHub issue closes the issue on merge, and a workspace run opens one linked PR
per changed repo. Afterwards the button becomes **View PR**. A workspace run's button reads **View PRs** and lists each
repository's PR; in the dialog, each repository row shows its own **View PR** link once its PR is open.

To push the branch without a PR, use **Publish** on the branch's row in **Where the work is** (Advanced). Once the
branch has commits the remote doesn't, the same button reads **Push changes** and sends them to the remote the branch is
already on. A branch that already has a PR never offers **Publish**. The row also says where the branch is published.

A run started from a GitHub issue ends its PR description with `Closes #N`. A run started from a prompt that names
issues of the PR's repository (the issue's link, `owner/repo#N`, or `#N` after a word such as "issue", "fixes" or
"refs") ends it with `Refs #N` instead, which links the issues without closing them. A description that already links
an issue gets no `Refs` line.

#### Shipping from a fork

If you work in a fork, set **Push remote** in the Create PR dialog to your fork and **Into** to the repository that
owns the base branch (usually `upstream`). Worca pushes to your fork and opens the PR across the two repositories; the
line under the pickers shows the direction, for example `me:branch → up/repo main`. A remote cloned through an SSH host
alias counts as its real host. [Azure DevOps](azure-devops.md) and [Bitbucket Cloud](bitbucket.md) don't open PRs
between repositories yet: push to the base repository instead. **Sync remote** can stay `origin` for Watch PR, which
takes the base from the remote of the PR's own repository.

### Create a PR when a run finishes

`pr.open` decides whether a finished run opens a PR: **Don't create a PR** (the default), **Create a draft PR** or
**Create a PR ready for review**. A run takes the first value it finds, in this order:

1. the run's own choice (the **Pull request when done** field in New run's Advanced section, or a Chat card or preset
   that sets it; only a value you changed is saved as the run's);
2. the project's setting, or the workspace's (Settings › Project › Pull requests; the Workspace page);
3. the team policy (`fields`, or `workspaceRuns` for a workspace run);
4. **Don't create a PR**.

The value is decided once, when the run starts, and saved with it: a later change to a setting never changes a run that
has started. The run's page shows it under **Pull request**, with where it came from and what happened. A run opens a PR
only when it ended done with its work committed and has no live PR yet. An error or a stop, uncommitted work, no commits
and a failed push are all written to the run's log. Runs of the Git automation, Watch PR fixes, rounds, conflict
resolutions, scans, memory runs, runs on the source branch and runs with no project never open one this way. A run
started from the CLI (`worca run`) does not either: there is no server to do it.

When this deployment sends PRs as the person who started the run (`WORCA_GH_AS_PERSON`), a starter with no connected
GitHub account opens nothing: the outcome says why and you get a notification. Worca's own credential is never used for it.

API: `pr: { open? }` in the `POST /api/run` body (a bad value is a 400 and starts nothing), `pr` in
`GET /api/run-defaults` (the setting with its source; `?workspaceId=` for a workspace), `GET /api/pipelines/:id/pr-auto`
(the run's saved value and outcome, read-only) and `GET`/`PATCH /api/workspaces/:id/settings` (`{ "pr.open": value | null }`).

### Watch PR and conflicts

With **Watch PR** on, Worca reads the open PR about once a minute. A failing check, a merge conflict or requested
change starts a fix run on the PR's branch, which pushes the fix. A failed check goes straight to a fix run: Worca
never re-runs CI on the same commit first. When a fix is due but the branch is busy (a run is using it, or a terminal
or action is open in the run's local copy), the watch says **Watch waiting** with the reason and starts the fix run
once the branch is free.

Watch PR fetches the base it merges from the git remote whose repository is the pull request's, else from the project's
**Sync remote**. If that copy lacks the base commit the PR reports, no fix run starts: the watch stops and says which
ref is missing. Fetch it, then **Resolve** for a merge conflict; for a PR that is only behind its base, turn
**Watch PR** off and on, since Resolve handles conflicts only. A Bitbucket Server PR is never matched to a remote: set
**Sync remote** to the remote of its repository.

Review feedback is any unresolved inline thread
or a review that requests changes from the PR author or a collaborator. A reviewer that is not a collaborator (a
review bot, usually) counts too once its login is listed in the project's Settings under **Pull requests ›
Reviewers that may trigger a fix**.

On GitHub, a PR-level comment from a listed reviewer counts too, if it was posted after Watch PR was turned on
and asks for code changes. Review bots also post notices ("review skipped", "rate limit exceeded"), placeholders
and summaries on the PR, so before starting a run Worca asks a small helper model (the project's classifier
helper when one is set, else the Quick jobs role) whether the comment requests changes; this costs well under a cent. A comment that doesn't is skipped
and noted in the run's activity log. A comment that does starts a fix run: Worca quotes it in the run and replies
with the result on the PR. Worca waits until the comment has not changed for two minutes, so a verdict still being
written is checked once it is finished. Editing the comment later (a bot that refreshes one summary comment after
each push, or turns a placeholder into findings) counts as a new comment and is checked again. Comments from
anyone not listed, and comments hidden on GitHub, never start a run. If the check can't run (the helper model is
unreachable), Worca tries again ten minutes later.

The reviewer list takes GitHub login names; on Bitbucket, list the account UUID (`{…}`). Azure DevOps already
counts every reviewer.

Some checks read only the PR's description and labels, not its code: on GitHub, a check from a
`pull_request_target` workflow (a "Linked issue" check, say). No commit can fix one, so Worca never re-runs it or
starts a fix run for it: it notes the check in the run's activity log and leaves it to you. When the PR is merged or
closed while a fix run is still working or paused, Worca stops that run and turns Watch PR off.

After a run, Worca also checks whether the branch still merges into its base. If it does, you get **Update**. If it
conflicts, the row that needs you offers **Fix conflicts** (Advanced), with **Fix in terminal** in its menu.

### Mock mode

To try Worca without spending anything, turn on **Mock mode** on New run (`--mock` on the CLI, or
`WORCA_MOCK=1` for a whole server). The pipeline runs against a deterministic offline mock, with no `claude` and no
tokens. It's meant for demos, development and CI.

![Runs in Simple mode: three runs waiting on clarify questions under Needs you, the rest grouped by project, and a finished run's summary open. Ready to ship, 21m 32s, $4.82, +36 −0 across 4 files](screenshots/running.png)

![The Create PR dialog for the finished run CSV export for contacts: 4 files, +36 −0, its worca-cc/ branch into main, Push remote and Into (GitHub) pickers set to origin; nimbus/nimbus-crm, a PR description previewed as What and How to test, Open as draft unticked and Watch PR ticked, Try it first with the Run, Test and Cursor buttons, and Cancel beside Create PR](screenshots/ship-it.png)
