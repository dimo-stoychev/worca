# Run sequences

A run sequence is a list of 2 to 20 ordinary runs for one Git project that Worca starts one after another. Run 1
starts at once; each later run waits for the one before it and starts on that run's feature branch. Nothing in a
sequence knows which workflow wrote its plans: each member is a run request, with a brief or a plan, as `POST /api/run`
takes one.

## Starting one

Over the API:

```
POST /api/run-sequences
{ "title": "Team accounts", "projectKey": "<key>", "workflowId": "wf_auto",
  "members": [ { "title": "Roles", "prompt": "Add roles" },
               { "title": "Invites", "plan": { "artifact": { "run": "<pipelineId>", "path": "p1t1-plan.md" } }, "dependsOn": [1] } ],
  "sourceBranch": "main", "pr": { "open": "draft", "mode": "one" },
  "guardrailsId": "normal", "engine": "claude", "execEnv": "local", "tags": [], "labels": [], "nightMode": false,
  "mock": false, "overlay": { } }
```

- `title` (1 to 120 characters), `projectKey`, `workflowId` and `members` are required. Every other field is optional;
  an unknown field answers 400 `unknown field "<name>"`.
- Each member has a `title` (1 to 120 characters) and exactly one of `prompt` (a brief of at most 32,000 characters)
  or `plan` (the same shapes `POST /api/run` takes for `plan`, see [Runs](runs.md)). A member may name its own
  `workflowId`; a member with a plan needs a workflow that takes one.
- `dependsOn` lists earlier members (1-based) a member builds on. The runs still go strictly in list order; a member
  that names a later one is refused ("Run 2 builds on run 3, which does not come before it. List the runs in build
  order.").
- `sourceBranch` is where run 1 starts; without it, the branch checked out in the project. A project with a detached
  HEAD and no `sourceBranch` is refused. As for `POST /api/run`, it may be a branch that is only on the project's
  remote (run 1 makes the local branch); one that is nowhere answers 400 "The branch … does not exist in …".
- The run settings (`guardrailsId`, `engine`, `execEnv`, `tags`, `labels`, `nightMode`, `mock`) go to every member;
  `overlay` only to the members that run the sequence's own `workflowId`.
- The answer is 201 `{ "id": "seq_<12 hex>" }`, 400 `{ "error" }` with the first refusal, or 503 while Worca is
  stopping (the same answer as `POST /api/run`). A refusal stores nothing.

A workspace, a Folder project, a run with no project and an unknown project key are refused with "A run sequence needs
one Git project."

## From a chat

A chat can propose a sequence as a card (type `run-sequence`): the title, the project, the workflow, the runs in order
and the settings it names. Its Start posts the card's own door of the same route:

```
POST /api/run-sequences
{ "askThreadId": "<chat id>", "askCardId": "<card id>", "sourceBranch": "<branch picked on the card>" }
```

- That is the whole body: everything else is read from the stored card. Any other field answers 400
  `unknown field "<name>"`. Both ids are needed ("askThreadId and askCardId must be provided together"); an id that is
  not a chat or card id answers 400 `invalid askThreadId or askCardId`, and one that names nothing answers 400
  `unknown askThreadId` or `unknown askCardId`.
- A card of another kind answers 400 "This card does not propose a run sequence."; a card that was already started,
  declined or replaced answers 409 `card is <state>`. While one press is being started, another press of the same card
  answers 409 "This card is being started.", so two presses start one sequence.
- **The branch rule.** `sourceBranch` in the body is the branch the person picked on the card: it wins over the one
  the card names. `syncBeforeStart` (true or false; anything else answers 400 "syncBeforeStart must be true or false")
  comes with a branch picked under **Remote**: the first run, and a plans-first sequence's first build run, start from
  the remote's copy of that branch. When neither the body nor the card names a branch, the project's
  **Chat runs: source branch** setting ([Runs](runs.md#chat-runs-source-branch)) decides, as for a run card's Start:
  - **Auto (HEAD)** (the default) and **Chat decides**: the sequence starts from the branch checked out in the
    project.
  - **Chat asks me**: the door answers 400 with `code: "source-branch-required"` and the project's key in `members`,
    and nothing is queued.
  - **Fixed branch**: the sequence starts from the project's fixed branch (a local branch, or one that is only on the
    remote). When that branch no longer exists, the door answers 400 with `code: "source-branch-fixed-missing"` and a
    message that names the branch and points at the setting; with no branch picked for the option it answers the
    same code. Nothing is queued.

  A branch named on the card or picked for it may also be one that is only on the project's remote, as for a run
  card's Start: run 1 makes the local branch.
- The answer is 201 `{ "id" }`, and the card turns `started` and names the sequence (`sequenceId`). Run 1 starts by
  Worca's next scheduler pass, usually at once.
- **Worca can press it for you.** When you asked for the work in your own message, Worca posts this same door itself,
  as you, under the same rules as a run card ([Chat](chat.md#work-starts-when-you-ask-for-it)); the card reads
  **Starting** meanwhile. Otherwise the card waits for your Start.
- A **plans first** card (Chat's answer to a large task, [Planning a large task](chat.md#planning-a-large-task)) holds a
  `plansFirst` in place of `members`; the same door starts it as a sequence that grows ([Plans first](#plans-first)).

**Each run is linked to the chat.** When a run of the sequence starts, it is linked to the chat the card is in, and
followed there: the chat shows its progress, its questions and its usual end notice (for a failure, "Run failed: …").
The link names no card, so a run that fails never turns the sequence's card failed; the sequence's own state says that.
A run that is resumed keeps its link. A chat deleted before a run starts gets no link, and the run starts all the same.

## Reading one

`GET /api/run-sequences/<id>` reads one: its state, how many runs are done of how many, each member (position, title,
state, its run's id, what it builds on, how many earlier attempts), the branch it started from, its pull request
setting and, while it is stopped, which run stopped it and how many wait after it. An unknown id answers 404
`No run sequence <id>.`

## How the runs go

Every member is a scheduled run ([Scheduled runs](scheduled-runs.md)), written in one go when the sequence is created:
run 1 is due now, run k waits **after** run k−1 and starts from its branch. The tickets carry the `hold` policy:

- While the run before works, asks a question, is paused or was interrupted and can still be resumed, the next run
  waits.
- When the run before is done, the next run starts on its feature branch.
- When the run before ends badly (an error, stopped by you or by the reviewer because the plan said to stop, canceled, missed or archived), the runs after it are not
  marked missed: they keep waiting, and the sequence reads **stopped**. No notice is sent for each of them.

A member's ticket is changed only from its sequence. Run now, Cancel and Change… on the Schedules page, `worca schedule
run-now|cancel|move` and the chat's schedule changes all refuse it with "Part of a run sequence. Use Retry, Skip or
Cancel the rest there." Stop or Delete on the sequence's row in Runs leaves its waiting members alone and names each
as skipped.

## When a run fails

A sequence stops when one of its runs fails, is stopped (by you, or by the reviewer because the plan said to stop), or could not start. Worca finds that stop on its next
scheduler pass (and right after each answer below) and tells it **once**, in one message:

- **A notice** in the Activity feed (Schedules › Needs you), kind `sequence_stopped`, for example "“Invites” failed. 2 runs after it are
  waiting." (or "was stopped", "could not start"; "It was the last run." when none wait). When the reviewer stopped it, the
  notice gives the reason: "“Invites” was stopped by the reviewer: the plan said stop. 2 runs after it are waiting." The
  sequence page, its card, the Activity row and the chat's event give the reviewer's reason the same way.
- **A card in the chat** the sequence was started from (type `sequence-stop`), when that chat still exists and is not
  archived. It names the run, how many wait after it and, when Skip would leave out more, "Skip also leaves out: …".
  When the reviewer stopped the run, its head reads "“Invites” was stopped by the reviewer: the plan said stop", on one
  line, with the whole text in its tooltip. The chat's list marks it unread.
- **On a chat channel** bound to that chat, the card is posted as text that says to choose in Worca, with an
  **Open in worca** link. When the reviewer stopped the run, the post's head reads the same, with the reason on one line.
  A channel that also receives notifications gets the card's post only, not the notice too:
  one stop is told once in each place. A channel not bound to the chat gets the notice as usual, labelled "Run
  sequence".

The same stop is never told twice. A new stop (another run, or the same run after a Retry) is told again. If Worca
stops between writing the stop down and posting the message, that stop is not posted; the sequence still reads
stopped in Runs, and the answers below still work. Away mode never answers a stopped sequence: it waits for you.

The three answers, on the card or over the API:

```
POST /api/run-sequences/<id>/retry
POST /api/run-sequences/<id>/skip
POST /api/run-sequences/<id>/cancel
{ "askThreadId": "<chat id>", "askCardId": "<card id>" }   (only from a card; otherwise send {})
```

- **Retry** starts the stopped run again as a new run, from the branch of the run before it (or from the sequence's
  source branch when it is the first). The failed run and its branch stay. A paused or interrupted run is resumed
  instead.
- **Skip** leaves out the stopped run and every later run that builds on it (`dependsOn`). The next run left starts
  after the last run that finished, from its branch; the runs after it keep waiting in order.
- **Cancel the rest** cancels every run still waiting and stops nothing: a run that is working finishes.

Each answer turns every open stop card of the sequence into its result ("Retried", "Skipped" or "Canceled the rest",
then the run's title), clears the notice, and answers 200 `{ "ok": true, "view" }` with the sequence as `GET` reads it.
Refusals:

- 404 `No run sequence <id>.` for an unknown id; 400 `unknown field "<name>"`, "askThreadId and askCardId must be
  provided together" or `invalid askThreadId or askCardId` for a bad body.
- 409 "This run sequence was canceled.", "This run sequence is done." or "This run sequence is not stopped." A card
  pressed after the sequence moved on reads "No longer stopped".
- 409 "This run sequence is busy. Try again in a moment." while another answer for the same sequence is running.

## Plans first

A sequence can start from one planning run and grow from the plans it writes. Send `plansFirst` in place of `members`:

```
POST /api/run-sequences
{ "title": "Team accounts", "projectKey": "<key>", "workflowId": "wf_build_plan",
  "plansFirst": { "workflowId": "wf_plans", "prompt": "Plan team accounts", "title": "Plan team accounts" } }
```

- `plansFirst.workflowId` is the workflow that plans; it must leave a plan index (`plans.json`), or the door answers
  400 "The workflow "<name>" leaves no plan index (plans.json), so nothing can be built from it." `plansFirst.prompt`
  is its brief (at most 32,000 characters); `plansFirst.title` is optional and defaults to "Plan: <title>".
- The top-level `workflowId` is the **build workflow**: every plan becomes one run of it, so it must take a plan.
  "Default" and any other workflow that writes its own plan are refused ("… cannot take one. Pick a workflow that takes
  a plan, or Auto.").
- `members` and `plansFirst` together answer 400 "Give members or plansFirst, not both." An unknown field inside
  `plansFirst` answers 400 `plansFirst: unknown field "<name>"`.
- `pr.mode` `stacked` is refused ("Plans first opens one pull request at the end."); the sequence opens one pull
  request for its build runs when they are done.
- The run settings go to the planning run and to every build run alike.

**How it grows.** The sequence starts with one member, the planning run (`plans: true` on it in `GET`, and the
sequence's `grow` names how far it got). When that run is done, Worca reads its plan index on its next scheduler pass
and writes one member per plan, in the index's order: the first build run is due at once and starts from the
sequence's source branch, each later one waits for the one before it and starts on its branch, and each plan's
`dependsOn` becomes the member's. Every reader counts the build runs only: the Runs list and the group page read
"Planning" until the plans became runs, then "1/3", "Run 1 of 3"; the planning run opens no pull request and is not in
the sequence's one. Every "Run k" you read is the k-th build run (the group page's Stop, its run logs and pull
requests, a refusal, the one pull request's sections), and the planning run has no number: its Stop reads "Stop the
planning run". A planning run that failed is told with its head alone: "“<title>” failed."

**When it cannot grow,** the sequence stops at its planning run and tells it once, as any stop is told, with one
sentence:

- **Open points:** "“<title>” has 4 plans. 1 still have open points: Billing. Build anyway, or plan again." Some plans
  still list open points, so nothing is queued until you choose.
- **No plans:** "“<title>” wrote no plans: <why>" (no index, an index that cannot be read, or one that lists no plan).
- **Too many:** "“<title>”: It wrote 22 plans; a run sequence builds at most 19 after its planning run."
- **Refused:** "The plans of “<title>” could not be queued: <why>" (the build workflow is gone or takes no plan, or a
  plan's run was refused, for example "Run 3: …").

The answers to a growth stop, on its card, on the group page or over the API:

```
POST /api/run-sequences/<id>/build    (only while it waits on open points)
POST /api/run-sequences/<id>/retry
POST /api/run-sequences/<id>/cancel
```

- **Build anyway** queues every plan as it is, open points and all. On any other stop it answers 409 "This run
  sequence is not waiting on open plans."
- **Plan again** (Retry) starts the planning run again; the sequence grows from the new run's plans. While the build
  workflow cannot take the plans (it is gone, takes no plan, or cannot run: its plugin is disabled, its graph is
  invalid), or while the planning run's own workflow can no longer leave plans (it is gone, cannot run, or no step of it
  writes `plans.json` any more), Plan again answers 409 with that reason and starts no paid run, since a new planning run
  would stop the same way. The chat's stop card then offers only Cancel the rest. The same check refuses a Retry of a
  planning run that failed. Both workflows are read as the runs will use them: with workflow tests on, that is the
  version in use, not a draft you are still editing (the door checks them the same way).
- **Cancel the rest** ends the sequence.

Skip leaves nothing to build: on a stop of the planning run it answers 409 "Nothing to build without its plans. Plan
again or cancel the rest." The answered card reads "Building anyway", "Planning again" or "Canceled the rest".

## The pull request

The sequence decides its pull requests, from its `pr` (`open`: `none`, `draft` or `ready`; `mode`: `one` or
`stacked`). A member's own PR setting is never read, so no member opens a PR of its own.

- **One pull request at the end** (`mode: "one"`, the default). Each run's page says "This run opens no PR of its own:
  the run sequence opens one pull request when every run is done." When every run is done or skipped, Worca opens one
  pull request from the branch of the last run that finished (and kept its branch) into the sequence's source branch,
  pushed as the person who started the sequence. Its body has a section per run: the run's last code review summary
  (at most 600 characters, without a code block the cut would leave open), or "Skipped." for a run that was skipped. The other runs show the same pull request, and
  Watch PR is turned on for it.
- **A pull request per run** (`mode: "stacked"`). Each run opens its own pull request as it finishes, based on the run
  before it until that one merges. A run's pull request body is its last code review summary (at most 600
  characters), or the run's title when it has none.
- **No pull request** (`open: "none"`). Nothing is opened, and no run logs why.

Every run starts from the branch of the run before it, so the last run's branch holds the work of all of them. When
the last run's pull request is merged into the sequence's source branch, the sequence reads **Merged** ("PR #1899
merged into dev"), whatever pull request the runs before it have or lack, and however it was opened (by the sequence,
from the run's page, or by hand). A pull request merged into another branch, such as the branch of the run before it,
does not count. Worca asks the PR's host for that branch once, after it first sees the PR merged, and keeps it in
`pipelines.pr_base` (see [Storage](storage.md)). A Run-after chain without a fork is read the same way.

A run's page reads "From the run sequence" beside the PR setting, and its breadcrumb reads "Runs › {sequence title} ›
Run {k} of {n}".

When the one pull request is not opened, every finished run says why, and the Activity feed (Schedules › Needs you) has a notice:

- A run whose work could not be committed blocks it: "One pull request for “{title}” was not opened: run {k} kept
  uncommitted work, so the last branch does not hold every run's work. Create each run's PR from its page."
- The person who started the sequence has no account that can push (when pull requests go out as a person), or the
  host refused it: "Pull request not opened for “{title}”: {reason}". Worca does not try again on its own.
- No run kept a branch with work on it: nothing is opened, and the runs read "the runs committed no work".

The run sequence's page shows the same reason on its card, under **Create PR**: "Pull request not opened: {reason}".

After **Cancel the rest**, one pull request at the end is never opened, also when the run that was working finishes
well later. With a pull request per run, that run still opens its own when it finishes well.

When the sequence will not open a pull request itself, its page has **Create PR** once every run is done or skipped. That
is the case for `open: "none"`, for one pull request at the end that was refused or never opened (for example after a
restart), and for stacked runs whose pull requests were not opened. The dialog offers **One** (the
branch of the last run that kept one, into the source branch) or **N stacked**, and it counts only the runs that kept a
branch: a skipped run, or one with no branch, gets no pull request. While the sequence is still opening its own, the page
reads "Opening its pull request" and has no **Create PR**.

After **Cancel the rest** the group reads stopped, so Create PR is on the last run's page instead.

A lost pull request: if Worca restarts between the moment the last run ends and the moment the one pull request is
opened, that pull request is not opened later. Create it from the sequence's **Create PR**. (Why: #1960, a finished
sequence that opened no pull request showed no way to create one.)

## In Runs

A sequence is one group row in [the Runs list](runs-list.md) (kind `sequence`), holding the runs that started and the
ones still waiting. **Add to group** never offers a sequence, and a run of a sequence cannot leave it or join a group of
your own. The group's page has **Create PR** under the conditions in [The pull request](#the-pull-request).

## Its files

When a sequence is created, each member's plan and files are copied into `<worcaHome>/sequences/<id>/<position>/`, so a
later run of that member still has them after the scheduled run that first used them is gone. See
[Where Worca keeps its state](storage.md).

## Good to know

- Fired scheduled runs are deleted after 30 days; the sequence keeps each member's run id in its own rows, so a member
  stays linked to its run after its ticket is gone.
- A sequence keeps its rows when its project is removed from Worca; its waiting runs then start like any scheduled
  run whose project is gone, and their start fails.
