# Chat

Chat (Ask Worca) is Worca's home page. It answers from Worca's own records, and any change it suggests comes as a
card you confirm. To drive runs from Telegram, Slack, Discord or Teams, see [Plugins](plugins.md). For the small things in the composer and the chats list, see [Chat basics](chat-basics.md).

## Which engine answers

A chat runs on the model you pick. The composer's model button lists each engine that has models. An engine with
none yet (Gemini CLI, Goose, OpenCode, Qwen Code) sits under **More harnesses** when it is installed on this machine:
pick one to open `Add model` on it in [Models > Catalogue](models.md#the-catalogue-tab). Once it has a model it gets its
own row and a chat can move to it. An engine that is not installed is listed at the foot of **More harnesses**, dimmed
and marked *not installed*, so a machine with one engine still has a way to add another. Its row opens that engine's
setup dialog (**Connect OpenAI Codex**, **Connect Goose**, … and **Connect Claude Code**, the same dialog for every
engine): the install command, the `WORCA_<ENGINE>_BIN` variable for a binary elsewhere, the sign-in step, a link to the
engine's section in [Models](models.md#chat), and **Check again**, which asks the server whether the engine is now
installed and ready. When no engine is installed, the model button says **Set up a harness**, and its menu is that list.
The browser extension has no dialog: its rows open the engine's setup section in a new tab.

The composer is a compact bar of icons: the **+** button (attach files), the project button, **Requirements** (when the requirements flag is on in Labs) and **Sets** (the layers icon, Advanced, shown once a set in play has a member), then
the context ring, the model button (Advanced), which carries the mark of the engine the chat runs on, and one voice control. In a design's chat, the
**Models and Build fast** gear sits beside the model button ([Design](design.md#in-the-chat)). A format picked on the
Chat home's Design tab puts the same gear there (Lead and Builders models, Build fast, Pictures) until you send or
take the format away ([Chat home](chat-home.md#the-feature-tabs)); a plain chat has none.

## A chat that is the home page

Open **Chat** from the first sidebar row or the worca logo. It's also the last row of the top bar's search (⌘K /
Ctrl K).

Chat answers from Worca's own records: runs with their diffs, progress and clarify answers, workflows and agents,
schedules, team metrics and policy, models, Actions, and tasks from installed trackers.

It reads code in read-only, detached worktrees, with an allowlisted `git` (`log`, `diff`, `blame`, `grep`…). You can
attach files of any type. Chat has no file-editing tools of its own. In agent mode (below) it changes
files only through commands you ask for.

Installed command-line tools, such as `gh`, `az` and `jira`, work in a chat once you are signed in to them. Ask for an
issue, a comment or a label and Chat checks the tool's login first, then runs it. It acts on a code host or tracker
only for what you asked, and asks first when the target is unclear or the action deletes or merges.

Settings › **Chat** (Advanced) sets:

- the turn limit and a cost cap per turn
- whether Chat may change and test-run your scripts
- opt-in web access, with a list of allowed domains

Chat spend counts toward the total budget. A team policy can preset these limits or narrow web access, but never
widen it.

## One scope per chat

The composer's project button (a folder icon; its tooltip names the scope) sets **No project**, a project or a
workspace, at every interface level. Changes act only
there.

When a No-project message is clearly about one of your projects, Ask asks with a card: **Switch to <name>** or
**Continue without project**. The same message continues once you choose. It never switches on its own.

A project you create or add from a chat card, the chat home's **More actions › Add project** or the scope menu's **Add
project…** becomes that chat's scope.

## Work starts when you ask for it

Ask for work in your own message and Chat proposes a run, then Worca starts it right away. It is the same card you
would have started yourself: the same checks, the same run, and the run is started as you. The card reads
**Starting** while the run is set up, then folds into the run's line (see
[Following a run from the chat](#following-a-run-from-the-chat)). Chat says "Starting" or "On it", never that the run
is already going.

The card waits for your **Start** instead when the first of these holds:

- **Start runs without asking** is off (Settings › Chat; it is on by default).
- The chat lives in a chat app (Telegram, Slack, Discord, Teams). It keeps its **Start run** button.
- You did not start this turn: Chat is answering a run that asked or ended, or another event, a click on another card
  included. One click is still your turn: picking a project on the card Chat showed for your own message (a chat with
  no project yet). It continues that message, so the run it proposes starts.
- Chat asks you to confirm, and the card shows its reason: work you did not ask for, work that deletes data or history,
  removes something other code or teams rely on, touches credentials, billing or production, or a target it is not
  sure of.
- The chat has read something from outside, in this reply or an earlier one, by itself or through a helper: a web page
  or a web search, a browser tab, a tracker's issue, a command's output, another MCP server's tool, or an answer from
  a model provider's or the team's server. A run whose task came from outside counts like its issue: a run started
  from a tracker's issue or a Git event, a Watch PR fix run, and a rerun or a round of one of them, when the chat reads
  it (its task, progress, files, changes or diff comments) or when it wakes the chat. A run started from your own words
  or file does not, so "when the run ends, do the next thing" still starts by itself. A message sent from the
  [browser extension](browser-extension.md) counts too (it carries the page's text), and so does a message that quotes
  another message's file. Text from outside could have written the proposal. The card says "This chat read a web page
  or another outside source, so it asks first.", and every later card of that chat asks too. A new chat starts fresh.
- The card needs you: it has a warning line, it runs on a schedule, or its project's folder is not known.
- Worca already tried to start 3 runs in this reply, or 10 in this chat in the last hour. The card says "Several runs
  were started from this chat already, so this one asks first."
- The start is refused: a branch to pick, the cost limit, a base that moved, an engine that cannot hold the
  guardrails, a team cap. The card stays, with "Not started by itself:" and the reason.

Every other change still waits for you: nothing changes until you apply its card.

Work becomes a **run proposal card**: the title, the brief (with **More** when it runs past two lines), the project
and workflow (a dot per step), the branches it starts from and creates, and one line for what needs you (a refusal,
a branch to pick, a warning or the note). A card that waits for you starts nothing until you click **Start**, or
**Schedule · <when>** for a proposal that names a time (see [Scheduled runs](scheduled-runs.md#chat)); **Decline** sets
it aside. A card started twice at once, by your click and by Worca, starts one run, never two. Chips next to
**Advanced** name what the proposal changes from your defaults (engine, guardrails, models, pull request, files, tags,
preset). The branches are two rows beside one small drawing, each row next to its dot: the branch the run starts from,
then where its work goes (the new branch, **the same branch**, or for several runs **a branch per plan, each on the one
before**). When the work goes to another branch, its dot sits on a line of its own that leaves the source's line; when
the run commits onto the source branch, both dots sit on the one line and the work leaves it and merges back. On a card for
one project the source is a button: it opens a list with two trees, **Local** and **Remote**, each with its branches
and a field that filters both. The branch you pick replaces the one the proposal named, and Start uses it; one picked
under **Remote** starts the run from the remote's copy of that branch. A line on the card that was about the old
branch goes away with it. When **Chat runs: source branch** asks you to choose and the proposal names no branch, the
button reads **Pick a branch** and Start waits for your pick. **Advanced** opens New run with everything the card
holds, to change anything before you start. A proposal saved before this card that suggested shaping the work first now reads
**Not available any more** with its title, and has no buttons.

Several plans to build one after another become one **card for several runs**: the title, the plans (**More** lists
each run with what it builds on and its files), the project, the number of runs and the workflow, and the branch line
(the first run starts from the source branch, each later run on the branch of the run before). Chips name a pull
request per run or none, and what else the proposal changes from your defaults. It starts by itself under the same
rules as a run card; when it waits, **Start N runs** starts the [run sequence](run-sequences.md#from-a-chat), and
**Decline** sets it aside. After Start the card keeps one line: the
sequence's state and **View runs**, which opens its group on the Runs list. A sequence card has no **Advanced** and
cannot be scheduled. In a chat app it shows the runs and says it is started in worca.

Ask for "auto", or for work that no saved workflow fits, and Chat drafts a **workflow card** you tune and **Save as
workflow**. When the work needs a script, a gate or a new agent, you get a graph card with **draft cards** for the
new agents and scripts.

Other changes are cards too: model and provider, workspace, Actions, team-metrics, team-policy and Away mode
changes, creating, adding or cloning a project, and reading a new website.

In Telegram, Slack, Discord and Teams, a chat app can also hold a freeform chat in a thread, once you turn on
**Freeform chat** for that plugin. A run proposal there is a card with a **Start run** button. Setup is in
[Plugins](plugins.md).

### A proposal with a plan

When a plan is already written, Chat can propose a run that builds it as written instead of planning again. The plan
is one of three things: a file another run left (Chat finds its path among that run's files, and can name some of
that run's attached files to go with it, at most 8), a file inside the project, such as `plans/billing-page.md`, or
the plan itself as text (at most 32,000 characters in a proposal; a longer plan is named as a file). A request beside
the plan is optional; with none, the run takes the plan's title.

The workflow must take a plan: Auto, or a workflow whose list line in the chat says "takes a plan", such as **Build a
plan**. Any other workflow refuses with one sentence naming it. A plan cannot repeat on a schedule, and a run takes a
plan or a tracker task, not both. Chat checks that the plan is there and fits before it shows the card; the run reads
and copies it when it starts. In a chat app the card names the plan on its own line (`Plan: p1t1-plan.md, from "Plan
the Copy link button"`), and **Start run** starts it with the plan there too.

### Planning a large task

**Chat counts the work first.** Before it proposes anything, Chat counts the task from the code it read:

- the parts it holds that could each ship and be used on their own;
- the areas of the code it touches;
- the decisions only you can make: none, some or many;
- the risk: high when it touches stored data, money, sign-in or security, or something other code or teams rely on.

Worca reads the counts, not Chat. A task is large with 3 or more parts, 2 parts in 3 or more areas, many open
decisions, or a high risk with 2 parts or some open decisions. A small or medium task is one run on the ordinary run
card. Chat says in one sentence what it counted and what happens next, for example "I counted 4 parts in 3 areas, so
this is planned first." Say "plan it first" or "just run it" in your message to decide yourself.

**A large task is planned first.** Chat proposes one card: under its title it reads "{project} · plans first, then
{workflow}", the workflow that builds each plan (a chat app's card reads **plans first, then build**). It starts by
itself under the same rules as any run card. It starts one [run sequence](run-sequences.md#plans-first) that grows:

1. Its first run plans the work, with a workflow whose line in the chat says "writes plans". It changes no code.
2. Each plan it wrote is then built by a workflow that "takes a plan", one run after another, each on the branch of
   the run before.
3. The sequence opens one pull request at the end.

Beside the chat every run of the sequence has its own group: the planning run, then each run that builds a plan, once
it starts. The planning run's group has a **Plans** card once a plan is known: one row per plan with the plan's own
state, such as "2 of 4 done" while the planning run works. A plan is done once it is written; the run that builds it
says how far the build is, in its own group. Worca draws the Plans card, so it has no ×; it leaves with its group.

**Only real questions.** The planning run decides by itself how many plans the task takes and what each plan owns:
it never asks you to confirm the split. It asks only what only you can know, such as a goal that can be read two ways
or a limit it cannot find in the code, all in one question card. When a plan still has open points, the sequence
stops before it builds, and its card says so: "… has 4 plans. 1 still have open points: Invites. Build anyway, or
plan again." Only you decide.

A planning run you start on its own still leaves its plans and their index, `plans.json`, as files of the run; ask
Chat to build them then. More on the planning workflow in [Workflows](workflows.md#shaper).

### Following a run from the chat

An answered proposal card folds into one line, in place:

- **Started:** the run's anchor, left at the place where you asked. A status dot, the words **Started run**, the
  run's whole name (a long one takes a second line; it is never cut), then how the run ended or what it waits for:
  *Needs you*, *Paused*, *Finished*, *Failed* or *Stopped* (nothing while it works). Then **Stop** (when it shows is
  below) and **View run**, which opens the run on the **Runs** page; a run sequence's anchor reads **Started runs**,
  says **View runs** and opens its group there. Only the dot is live: it breathes while the run works, stands still
  when the run needs you, and is a check once the run is finished. The anchor says no step, no task count and no
  time: the run's card beside the chat has them. It follows the run live, and re-reads it every 30 seconds while the
  chat shows. A run that is gone reads *Not found*, with no button; a start that failed after the run existed reads
  "Run failed: {reason}". The chat posts no separate "Run started" row.
- **Declined** with the title and **Undo**, which puts the card back as it was proposed.
- **Superseded** with the title and **See newer**, which scrolls to the newer proposal.
- **Scheduled** · when, with **Edit**, which opens the Schedules page (Repeating for a series, Once otherwise).
- **Not started** with the title, when the start failed before a run existed; the reason is the line's tooltip.

A run the chat follows with track_run gets the same anchor, with the words **Tracking run**; a pull request's fix
run reads **Started run**. There is no large run card any more: each run the chat follows also has its card beside
the chat, which says where the run is, who works and on what, and what it waits for
([Widgets on screen](#widgets-on-screen)).

**Who works now: the agents line.** While agents work in the runs this chat follows, one small line sits at the end
of the chat, on top of the message box: "2 agents working · 2 runs". It is one line for all the runs, it stays in view
while you scroll, and new messages go above it. When nobody works (the runs start, are paused or have ended) the line
is gone. Press it and it opens like a console: each run is a heading, under it its agents ("Plan  Invites"), then the
helpers each agent started, and under every one an arrow with what it does at this moment ("Read src/billing.mjs"),
which changes as it moves on. Press a run's name there and the chat goes to that run's anchor, which lights up for a
moment. While an agent waits for your answer the line stands still and says so first ("1 agent waits for you · 1
working"). The line says nothing about the steps: that is on the card beside the chat. For a run this tab does not
follow live, the words are as new as its last read (every 30 seconds).

**Stop on the anchor.** It shows only while the pointer or the keyboard focus is on the anchor (always on a touch
screen). It never shows for a run that was interrupted. For a run this browser tab follows live (it gets
the run's frames), it shows while the run works, asks or is paused; for any other run, only while it is paused. It
opens the run page's own *Stop this run?* warning, and stops that one run, also when the run is one of a group.
A run sequence's line stops the member that works, under the same rule; the sequence then stops there.

**What moved to the Runs page.** Pause, Resume, the workflow graph, cost and the changed files are on the run's page
(**View run**). What the run waits on, **Resume** for a paused run, the result, **View PR**, and at Advanced **Create
PR** and **Fix conflicts**, are on its card beside the chat.

While the chat follows a live run, the composer's **→** chip, named after the run, sends a direction to the run
instead of a message to the chat. The chat still posts when the run waits for an answer, pauses, fails or finishes.

**A run's question as its own card.** Every run the chat follows asks its questions on a card of their own in the
conversation, at every interface level and with no flag: a run started from a proposal card, a run the chat tracks
(track_run), a Requirements feature's run and a run of a sequence. The card holds the run page's own form for that
question, with **View run**; the run's line draws no question, and the chat posts no "waiting for your answer" line.
A question that was already open when the chat began to follow the run gets its card then, once. A pull request's
fix run stays quiet: it posts no question card. The chat follows a run while Worca runs, so after a restart a tracked
run gets its card again only once it is resumed. Answer it there, on the run page or from a chat channel's `/answer`:

- Answered by you (the chat's owner, or anyone on an install with one person), the card goes and one line stays:
  **You answered** with your answer, for example "You answered: Who may invite people? Admins only".
- Answered by another person, by Away mode, or by a recovery that settled itself, the card reads **Answered
  elsewhere**.
- When the question goes away unanswered, the card says why: "Not answered: the run was paused.", "… was stopped.",
  "… failed." or "Not answered: Worca restarted while the run waited." A restart closes every card still open.

A chat channel shows such a card as its heading in bold and "Answer it in worca.", with **Open run**. The chat itself
sees the card on its `cards:` line as `run-question <id> <state> "<heading>"`; only the person answers it.

**The chat replies when a run asks or ends.** This is on unless Settings › Chat › **Reply when a run asks or ends**
turns it off. A run started from a proposal card in this chat wakes the chat by itself: when the run asks a question,
and when it finishes, fails or is stopped by Worca. The chat answers in a sentence or two (or says nothing, and then
nothing is drawn; the reply's cost still counts in the chat's totals): what the run produced or why it stopped, then
the one next step that fits, as a widget button or a card. It knows the run's pull request and its change ("Changed:
+822 −120 in 14 files.") when Worca has them. Its reply carries the unread mark like any other, and nothing it offers
starts by itself.
It is not woken:

- for a run you stopped or paused, or a run the chat only follows with track_run;
- for a question Away mode answers, or a recovery question;
- in an archived chat or a chat bound to a chat channel;
- once the total cost limit is reached.

A run sequence started from a card in this chat wakes it once when the line of runs stops, and once when it is done.
A member's own question wakes it as any run's does, but a member that finishes, fails or is stopped wakes nothing by
itself: the stop says it ("stopped at run 2 of 4, "Invites": it failed.", with how many runs after it wait, and the
note that its card offers Retry, Skip and Cancel the rest, which only the person decides), and so does the end ("is
done: 4 of 4 runs built.", with how many were skipped). A member you stopped, and a sequence that was canceled, wake
nothing. After a restart Worca no longer knows who stopped a member, and treats it as stopped by you.

A woken reply may read (runs, their files and diffs, the chat's own files, Worca's setup), post cards and set
widgets. Every other tool answers "Not applied: a reply to a run event does not act. Ask again in this chat.", and no
MCP server is loaded. Each reply takes at most 12 steps and $0.50; a run wakes its chat at most 6 times an hour, and
a chat wakes at most 20 times an hour. Events that come while the chat is replying wait for it, and a newer event of
the same run takes the place of an older one still waiting. When every chat slot is busy the reply waits up to 10
minutes for one, then the chat says it could not reply. Turn the replies off with Settings › Chat › **Reply when a run
asks or ends** (on by default).

A pull request opened from a chat card keeps reporting there. The card shows its Watch PR status. Each fix run that
Watch PR or Resolve starts on it appears in the chat as its line, and its card beside the chat, as any run does; the
run page says what started it and how it ended.

## Security and sandboxes

Chat knows how this Worca is set up. Every message carries one `security:` line. It names the setup (native,
container, hardened box or hosted), the credential broker, agent users, the outbound network, where the proxy login
lives and the default execution environment.

Ask it "is this run sandboxed?", "why can't I use Docker?" or "what does the hardened box protect?". It reads:

- **the security posture**: the same rows as Settings › General › Security.
- **the execution environments**: Local, Local sandbox (Docker) and E2B sandbox. Each says ready or why not, the slots
  in use and the cap, and the wait limit.
- **a project's sandbox environment**: its network (open or allow), its template or image, its environment spec and
  its builds, current or stale.
- **the secret vault**: its state, the OS key store's name and how many saved secrets of each
  kind are in it or still in files. Never a value, a name or a key. The `security:` line then carries `vault=`. Chat
  changes nothing here: see [Secrets and the vault](secrets.md).
- **a sandbox run**: waiting for a slot, building the image, the answer-by time and the files held for review.

It states the claim exactly: no model key, no git token and no proxy login in an agent's reach. It never says "no
secrets". MCP registry secrets stay in reach of the runs that use them. A Local run on a native install is not
sandboxed.

A run card that asks for a sandbox runs the run start's checks first. When Docker is not running or E2B is not set
up, Chat says so and offers Local.

Chat changes a project's sandbox with cards you apply:

- **the environment spec**: pinned tools and apt packages. Set or clear it.
- **a build** of the project's template or image from its spec. It runs on the Worca server.
- **the sandbox settings**: the network (open or allow) and the template or image.

Chat can also change the Docker and E2B limits in Settings › Runs, with a receipt and Revert.

Chat never changes the credential broker, agent users, the allow-list or the box's base image. Whoever runs Worca
sets those. In the hardened box, Chat adds a project by cloning it only. Chat's own file tools never read the proxy
login file, `/run/secrets` or the egress sidecar's data.

### Known limits of the command guard

In agent mode, a check runs before each of Chat's own commands. It refuses a command that names the proxy login,
Docker secrets or the egress sidecar's data, however the path is spelled.

The check is a guard on Chat's own commands, on an install where Chat runs as you. It is not the security boundary.
The boundary is file permissions, agent users and the egress sidecar. On a native install, an agent or a chat that
runs as your OS user can reach every file you can read.

When a command holds something the check cannot work out, it treats the whole command as unsure. That includes a
variable set at run time, `$(…)`, `eval`, `read` or a `cd` to such a folder. An unsure command is refused when any
word names `secrets`, `egress` or the proxy login file. It is also refused when it runs a reader that walks folders
(`find`, `grep -r`, `rg`, `tar`, `cp -r`, and a few more) without plain paths. The refusal says how to rephrase it.
Put a `cd` to a written-out path first, then give plain paths.

What the check does not catch:

- A program that builds a path when it runs: a script, `python -c`, `node -e`.
- A symlink made earlier that points into a protected folder.
- A tool that reads a folder it is not told about, such as a config file that names one.
- Any other way of spelling a path. Each new one goes on this list, not into the check.

For the secret vault the check refuses the OS key store tools (`security`, `secret-tool`, keyring modules) and
`worca secrets export`, `reset` and `ack`. It matches them after removing quotes and backslashes. It also refuses an
unsure command that names those tools or Worca's own CLI, or that holds a `$'…'` string with a backslash escape.

The check reads text, so it is defence in depth. That is why `worca secrets export`, `reset` and `ack` run only in a
person's own terminal, after they type a word the command shows. No variable or option lifts that. On a native
install, anything that runs as your OS user can reach the OS key store. The secret vault is at-rest encryption, not a
sandbox.

See [Security overview](security-overview.md) and [Secrets and the vault](secrets.md).

More: [Choose a setup](choose-a-setup.md), [Security overview](security-overview.md),
[Environment spec](environment-spec.md), [Network proxy](network-proxy.md).

## Agent mode with a shared terminal

Chat can run commands such as tests, builds, linters and git in a run's or a project's folder. It uses up to 3
terminals per chat, which appear as tabs in the terminal pane, where you can type too. Each command shows in the
chat as a card with **Stop** and **Output**. Chat changes files only through commands, and only when you ask.

Shells get a cleaned environment and a command check. That isn't a sandbox. A hosted Worca allows no commands
unless `WORCA_TERMINAL_REMOTE=1`. See [Terminal](terminal.md).

## Reply style (verbosity)

Choose how long Chat's answers are: **Detailed**, **Normal** (the default, unchanged), **Concise**, **Terse** or
**Caveman** (minimal words, fragments). Every engine gets the same style. The Workflows composer and Design chats
keep their own style: a design chat has no **Style** button, and `/verbosity` there only says it does not apply.

- **This chat:** the **Style** button in the composer row (`Style · Default` until you pick one), or type
  `/verbosity terse` and press Enter. `/verbosity default` (or `reset`, `auto`) goes back to your settings, and
  `/verbosity` alone shows the current style. The command is never sent as a message, typed, dictated or queued; a
  toast confirms it. A pick made while a reply streams applies from the next reply. The pick is saved with the chat,
  and a new chat's pick is saved with its first message. If a pick cannot be saved, the button goes back to the saved
  style and a toast says why; a pick made while another chat is still loading changes nothing, and a toast says so.
- **Your setting:** Settings › Chat › Limits & access › **Reply style**, or ask Chat ("make your answers terse":
  `change_setting chat.verbosity`, with a receipt you can revert). **Default (follows team / Normal)** stores no value
  of your own.
- **A project:** the project's Settings tab › Chat › **Reply style**, or `change_setting` with scope "project".
- **The team:** a team policy can set `ask.verbosity` as a default ([Team policy](team-policy.md)).

The first one set wins: the chat's own pick, then the project, then your setting, then the team default, then Normal.
The team default applies only to a chat in a project: a No-project or workspace chat uses its own pick, then your
setting, then Normal.

A style changes only Chat's own prose. Tool arguments, the brief of a run card or any other proposal you confirm,
code, commands, ids, paths, links, chips, and the warnings and confirmations Chat must give are always written in
full.

Each finished reply, and the running one, shows its tokens next to the context fill and the cost:
`12.3k ctx · 12.3k in · 456 out · $0.10`. **in** counts everything sent to the model, including cache reads and
writes; **out** is what it wrote. See [Costs](costs.md#tokens-per-reply).

## Pinpoint

Select text in a chat answer, a markdown artifact or the Diff tab. You can then **Explain** it, ask for
**Alternatives**, leave a note or comment, or send it to the chat. Comments on a diff can become a fix run.

## Per-agent models for one run

On a run card for a saved workflow, Chat can pick a model and effort for each agent step from the models the run's
default harness runs. A step the workflow or the project sets to another harness keeps it.
Judgement steps get the top price tier, and mechanical steps the cheapest capable model, Anthropic first, then
OpenAI. It picks a premium-tier model such as Fable 5.1 only when you name it.

A chip next to **Advanced** names the picks (*2 custom models*), and **Start** sends them. To change or reset any of
them first, open **Advanced**: New run shows them in its Agents section, where a row's model opens the harness ›
provider › model picker. When a step's harness cannot hold the guardrail rules, Start asks before it runs without them.
The picks apply to that run only.
More in [Models](models.md#per-agent-models-for-one-run).

## Files in the chat

When Ask makes or finds a file you should see, it puts it into the reply as a files card. That might be a
screenshot it took with `run_command`, a chart, a report or a run artifact. Images show inline and other files as
rows. A click opens a viewer with zoom, next and previous, and Download. **Show in folder** opens the folder the
file came from.

Files are copied into the chat. Credential files, and anything outside the chat's folders, are refused. See
[Files in the chat](show-files.md).

File paths and web links in answers, and the assistant's own tab tools, open in the tool panel
([Terminal](terminal.md#the-tool-panel)). This needs **Tool panel** in Settings › **Labs**, which is off by default.

## Widgets beside the chat

The chat can keep a few small cards, called widgets, beside the conversation: a checklist for the work in hand, the
plans of a run, a run's progress. The chat writes them with its `set_widgets` tool and reads them back with
`get_widgets`, so it knows what you see. Every chat has them, at every interface level, except the workflow editor's
chat.

- A chat keeps at most 6 widgets. Each has a title and up to 12 rows.
- **Written rows** hold what the chat says: a label, a mark (done, waiting, a question for you, failed) and a short
  value at the right. They change only when the chat writes again. A written row can open a run's file or a file of
  this chat.
- **A written row can draw one piece** instead of its value, one per row:
  - **cells**: 1 to 24 small cells, each done, working, waiting or failed, one per item; the label and a short value
    sit under them. This is the only piece that keeps the value.
  - **ring**: a ring with "{done}/{total}" inside (done out of a total of 1 to 9999), then the label.
  - **changes**: lines added in green and removed in red, the number of files at the right if given, and a bar in the
    same proportion.
  - **clock**: the time since a moment, or the time left until one (an ISO time with its zone), as `m:ss` under an
    hour, then `1h 12m`, ticking once a second; a countdown stops at 0:00.

  A piece that does not hold is refused, and the chat is told what each one takes; nothing is stored.
- **Bound rows** follow a run by themselves: its state, its steps or its files. Worca fills them in from the run and
  keeps them current while the run goes on, with no turn of the chat. A row can only name a run the chat can see and a
  file that is there; the chat is told what to fix otherwise, and nothing is stored.
- **A button offers a run: pressing it starts the run.** A widget has up to 2 buttons, each carrying a run proposal
  (one run, or several in a row) that is checked when the chat writes it and again when you press. A press posts
  "You pressed" and the proposal card, and starts no turn of the chat. A press counts as asking in a message: Worca
  starts the card, under the rules in [Work starts when you ask for it](#work-starts-when-you-ask-for-it). The card
  waits for your **Start** instead when the chat wrote the button while answering a run or another event (even into a
  widget you hid, which stays hidden; also after a later reply to you kept that widget, showed it again, or sent that
  same proposal again in any widget), when the
  proposal asks you to confirm, when the chat read something from
  outside, when **Start runs without asking** is off, and in the other cases listed there. While the card waits the
  button reads "Waiting for your answer"; once the run starts, the button becomes a live row of the run (or of the
  run sequence). Decline the card and the button is ready again; a new press then replaces the declined card. A button
  starts its proposal once: when the chat later writes that button back with the same proposal, a press opens the
  card that started, is scheduled or is being started, and starts nothing. A new proposal on the button is a new offer.
- **Fold and hide are yours.** Click a widget's title to fold it, and again to unfold it. The × hides it. A widget you
  hid stays hidden when the chat writes its widgets again: only you bring it back, by asking for it in a message.
- An event (a run that ended, a scheduled run) can change the widgets too, but never brings back one you hid.
- Widgets show in the Worca app only, never in a chat app such as Telegram or Discord.

Where they show and how they look: [Widgets on screen](#widgets-on-screen).

## Widgets on screen

A chat can keep small cards beside the conversation: a checklist, a list of plans, the files of a run. The chat writes
them; they show to the right of the conversation whenever the conversation keeps at least 480px beside them. The cards
are square tiles with large rounded corners, in dark and in light. One orange accent marks what happens now (a row at
work, the step a run is on, a card's main button); what is done is grey, and the words say the state. On a
narrow window, a phone or in the side column they fold to one strip above the message box instead: the first group's
or card's mark and title, and "+N" for the others. Click it to open the cards in a sheet over the right side of the
chat; Escape, a click beside the sheet or the head's **Widgets** button closes it, and the focus goes back to the strip.

**Runs the chat follows** come first, each in its own group: the run's card, with the run's name as its top row,
then the widgets about that run. A group is always one run. A chat follows a run it started from a proposal card, a run it
tracks (track_run) and every run of a run sequence it started: a sequence has no group of its own, each of its runs
has one, from the moment the run starts. It shows every run still going and the three that ended last. The chat reads
what it follows again when a run settles, is archived or is deleted: an archived or deleted run leaves the column at
once.

- The run's card shows the run's name and the clock, the state in large type ("Building", "Needs you", "Ready to
  ship", "Done"), the run page's status line, the checks as cells, what the run waits on, who works (two agents at
  most, then "+N more agents"), one file of the run and, at its foot, its one action as a wide button.
  While the run works the card follows it live from the page's own copy of the run. Once the run has ended, the card
  says what the server read of that ending, as the run's line in the conversation does: that read is made again when
  the run settles and when its pull request changes, so a chat you open long after the run ended says **Done** or
  **Ready to ship** at once.
  Between the run's last step and the moment Worca has settled it (its changes counted, its branch kept) the card
  says **Finishing** and offers only **Open**: no Create PR or Fix conflicts shows before the run has settled.
- The action: **Answer** scrolls to the run's question in the chat, **Resume** resumes a paused run, **Open** opens
  the run. Once the run is done, **View PR** opens the pull request in a new tab, **Create PR** and **Fix conflicts**
  (Advanced) start as on the run page, beside **Open**; Create PR opens the dialog with the run's project, and when it
  cannot open, the column says why. A run that left nothing to ship (it changed no code, as a run that only writes
  plans) reads **Done** and offers **Open** and no pull request. A run that ended with changes reads **Ready to ship**
  with one quiet line under its sub-line, the size of the change ("14 files · +1,204 −318").
- A paused run says why in place of "Nothing runs until you resume": "Cost limit reached", "Usage limit reached"
  (with the time it resets, when known), "Total budget reached", "Team cap reached", "Paused for a restart". Resume
  shows only when the run can be resumed; a run that cannot says "It cannot be resumed" and offers Open. A run that is
  pausing says **Pausing** and offers nothing until it has stopped.
- **The card's file** is one a person reads. It leaves out what the run started with (its prompt, its plan, the files
  handed to it), Worca's own records of the run (its results, the diff patch and the like) and a second row of the same
  file. Of the rest it shows the newest document (Markdown, text, HTML, PDF, an office file); with no document, the
  newest file. "+N" counts the other files, and the viewer's arrows walk through them. When another card of the run's
  group already opens the run's files (a widget docked under it whose rows open them, or the run's Plans card), the
  run's card shows no file row of its own: the chat's choice wins.
- **The Plans card** of a run that writes plans first stands under the run's card: one row per plan, which follows its
  task. While the task plans the row says **Planning**; once the plan is written it says **Done**, with no reload, and
  the row becomes a button that opens the plan in Worca's file viewer. A row whose plan is still being written is not
  a button.
- A widget about that run, or one whose rows all follow it, sits in the group under the run's card (the Plans card
  first), with its own fold and ×. The run's cards are one stack of one width: inside a run the cards are 6px apart,
  with nothing between them. Between two runs, between a run and a loose card, and between two loose cards, the cards
  are 32px apart, with a thin grey line across the middle of that space.
- Click the run's name to fold its group, and again to unfold it. A group is open while its run goes; a run that
  ended folds its own card by itself, and the cards under it stay shown. Folded, the run's card is one row: a mark for
  the state, the run's name and the same word the open card says, short (Done, Ready, Needs you, Failed). A fold of
  your own (the choice is kept for the chat) also hides the cards under it, and the folded row then shows "+N" for
  them; a card under it with a button ready to press is never hidden by a fold.
- A group has no ×: it leaves when the chat stops following the run. A run the chat starts shows within a moment, and
  the card follows the run live, with no reload.
- **Names on two lines.** The run's name, a card's name and a row's text wrap to a second line, then are cut;
  pointing at one shows the whole text. The clock and the fold arrow stay on the first line. A file's name is one line
  that gives way in its middle, so its end (`-review.md`) always shows; a folded run's name is one line.
- **As tall as what they hold.** A card has no set height: it is as tall as its rows, its words and its buttons.
- **Runs of this chat, on the strip.** Where the cards fold to the strip, every run still going gets a row of its own
  on top of it, up to 3, then "+N more": the run's agent, its title, what it does and who works on it, its cells (or
  its round) and its time. A row opens the sheet at that run's group. Loose cards keep the strip's usual row under
  the runs; with no run going the strip shows only that row.
- **The head's label** says how the chat's runs are doing, in the chat's head before its figures: "2 runs need you"
  (amber), "1 run starting", or "2 runs · 3 agents working" (peach, pulsing). It is hidden when no run goes, and it is
  not a button.

- A card has a title, then one large figure where its rows can be counted (how many are done of how many, as "2/5"
  over one segment per row, or "6 files"), then its rows. A row may be the card's picture instead: cells, a ring, the
  lines a change added and removed, or a clock. A row that names a file opens it in Worca's file
  viewer: a run's file, or a file of this chat. A file that is no longer in the chat says so.
- A card's buttons are at its foot, the main one at the right. A button you pressed says **Starting** until its run
  shows.
- Click a card's title to fold it, and again to unfold it. The fold is kept for the chat.
- The small × (shown when you point at the card) hides the card. **Undo** in the toast brings it back, unless the chat
  changed its cards since.
- The cards follow the chat as it writes them, with no reload.
- The **Widgets** button in the chat's head (a panel icon) folds the column to the strip for this chat, and opens it
  again. A chat you folded this way stays folded until you open it; the browser keeps the last 200 such chats. Where
  the column has no room, the button opens the sheet. The button is not there while the chat has no widget and
  follows no run, or in the side column.
- A run sequence the chat bound to a card shows one row per run, in order, each with its state; a row opens that
  run's page. A step that runs once per item (a step that splits its work into tasks) shows one line per item under
  it, with the item's state, once the step has split; the lines follow the run as it goes.
- **Buttons.** A card can end with up to 2 buttons; the first is the card's main one. A press posts the run proposal
  into the chat and scrolls to its card (it waits a few seconds for the card to show). While the card waits for you
  the button reads "Waiting for your answer"; while its run starts, "Starting…"; once you schedule it, "Scheduled".
  A button that cannot be pressed stays in the tab order and says so to a screen reader, and a second press while the
  first is out does nothing. When the chat is replying, a press says "The chat is replying. Try again in a moment."; a
  proposal that no longer holds says why it can't be started any more. A button the chat removed meanwhile just
  reloads the cards. A press answered after you moved to another chat shows nothing there.
- On the strip, the first card's first button sits beside the titles (shared with the card: one press, one post). A
  strip that starts with a run group has no button.
- **A screen reader hears** "Shown beside the chat: {title}" the first time a card or a run group shows in a chat,
  and "{label}: waiting for your answer" (or starting, scheduled, ready) when a button changes state. Rows that only
  move say nothing. Tab goes through a group's fold button, its run card's buttons and links, then the cards under
  it; in a card through its fold button, its ×, the rows that open, then its buttons.

## Memory

Say "remember …" or state a lasting preference, and Ask saves it to Worca's memory. Global memory is for how you
work. Project memory is for facts about one repository. Pipeline agents load the same memory. You can view, edit or
delete a note, and restore an earlier snapshot of the notes, on Settings › **Memory** and on a project's **Memory**
tab. More in [Memory](memory.md).

- A run loads memory as it was when the run started, and a resume loads that same set. Each step records which set
  it loaded (a sha256 in the step record; the files are in the run's `memory.json`).
- A pipeline agent writes its notes into memory itself, after each step of the run. A run in a sandbox (Docker or
  E2B) proposes them instead: they wait under **Waiting for approval** on the Memory page (or
  `worca memory proposals`) until you approve or reject them.
- A note with `roles: reviewer` (agent keys, comma-separated; `ask` is the chat) loads only into those agents.
- **Run without memory** on the New run page (`--no-memory`, or `noMemory: true` in `POST /api/run`) starts a run
  that loads none and writes none, to compare runs with and without it.
- Pipeline agents on Claude load only the project's own Claude Code settings, not your `~/.claude` hooks, plugins or
  skills. The project setting **Runs load my Claude Code setup** brings them back.

## Voice

The composer's mic has three modes. It dictates once, lets you talk and read the replies, or holds a hands-free
conversation that reads replies aloud. Hold the mic to start the hands-free mode.

Whisper and Kokoro run in the browser, so audio never leaves the computer. You can also point either side at your
own speech server. Voice needs `https://` or `localhost`. It listens in about 99 languages, and the built-in voice
speaks English. See [Voice mode](speech.md) and [Voice languages](speech-languages.md).

![The Chat page with its chat list: a finished "Paginate the search endpoint" run card for nimbus-crm with elapsed time, cost, its workflow graph and the result (Ready to ship, +29 −2 across 4 files, the top changed files listed) then a follow-up answer about the docs repository](screenshots/ask-worca.png)

![Chat agent mode: the chat "Run the CRM tests" with a Command card for npm test in nimbus-crm · main, exit 0, its 13-line output open showing one passing test, and the answer below it, beside the Terminal pane on the right with the chat's tab and the same bash session's npm test output](screenshots/ask-terminal.png)
