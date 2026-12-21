# Unreleased

Notes on merged features that have no release page yet. `/worca-changelog` folds
them into the next page and empties this file.

## A new setup guide

**The setup guide is new. Each step asks one thing, and Finish takes you to Chat.**

Setup is now a short guide: Welcome, Network, Harness, Models, Roles, Preferences and Review. Welcome shows what Worca
found on this machine and what needs a look. Each item has a command to copy and **Check again**. Network shows only
when it needs an answer.

Harness is where you pick your coding tools. One card says where runs start. Tools that are not ready show how to fix
them. Antigravity is there in place of Gemini CLI.

Models lists your providers, one row each. Add GitHub Copilot, an OpenAI-compatible server or an Anthropic-compatible
gateway. Then tick the models you want, or search for them. Nothing is added until you tick it.

Roles has three choices. Keep Worca's picks. Use one model for everything. Or choose a model and an effort for each job.
Worca tests your models when you apply. Ready shows which ones answered, with **Try again** and **Pick another**. You can
set up Pictures there too.

The machine check (`GET /api/setup/detect`) gains a `gh` row, the Claude Code sign-in facts, each engine's `cause`,
`timedOut` on a check that ran out of time, and the `platform`.

Chips: Setup · Models

Pull requests (add each number when it opens):

- A new setup guide

## Git event automations are out of Labs

**Git event automations are now always on.**

A project's and a workspace's Automations tab and Settings › Automations are there at the Advanced level, and the
webhooks answer to a signed delivery with no switch to flip. If you had them off, nothing changes by itself: your rules
and Auto-handle switches stay stored and show as off, nothing polls GitHub or Azure DevOps, and open items are settled
as skipped. Turn a rule on in the Automations tab when you want it.

Chips: Automations · Labs

Read it: [Git event automations](../git-automations.md)

Pull requests (add each number when it opens):

- Git event automations are out of Labs

## Tool tabs in workspace chats

**The assistant can now open Files, Browser and Terminal tabs in a chat pinned to a workspace.**

`open_tab` takes a `projectKey`, a member project of the workspace. A Files or Terminal tab then opens in that member's
folder, and `screenshot_tab` and `read_tab` work on its Browser tabs. A call with no member is refused with the list of
members, and so is a project outside the workspace. The panel's own icons in a workspace chat stay as they were.

Chips: Chat · Tools

Pull requests (add each number when it opens):

- Tool tabs in workspace chats

## Schedule a memory defragment

**A memory defragment can now run on a schedule, once or on repeat.**

The **▾** beside **Defragment** on Settings › Memory and on a project's Memory tab offers **Schedule…**. It opens
the New schedule dialog set to Memory defragment and that scope, weekly on Monday at 09:00 to start with. The dialog
also lists Memory defragment among its workflows at Advanced and up: it then asks for the memory scope, Global or This
project, in place of the task, and a global one runs on the picked project. A defragment can be scheduled while another
one on the same scope runs. On the Schedules page such a row says which memory it defragments, and its Details name
the scope.

Chips: Memory · Schedules

Pull requests (add each number when it opens):

- Schedule a memory defragment

## The tool panel lines up with the page

**The tool panel beside a page now draws its lines on the same rows as the page.**

The panel's tab strip is as tall as the top bar, so its line meets the top bar's line on every page, in the narrow
full-screen sheet too. The **+**, **Maximize** and **Hide** buttons sit on the tabs' middle. Beside a chat, the first
bar of each tool (Terminal, Browser, Files, Design) is as tall as the chat's header, so the second line continues
across as well. A new browser check, `npm run verify:tool-panel-head`, measures both lines and the buttons beside a
chat at 1440px in light and dark, beside the project page, beside a live run page (where the tools' first bars keep
their own height) and in the 800px sheet.

Chips: Chat · Tools

Pull requests (add each number when it opens):

- The tool panel lines up with the page

## More actions joins the tab row

**More actions** is now a ⋯ button at the right end of the Chat home's tab row, and the cards no longer jump when you switch tabs. Build gets a **Write a script** card.

## Your designs open on the Chat home

**Your designs now open under the Design tab's cards, and the separate design start page is gone.**

On the Chat home's Design tab, **Your designs** opens your newest ten designs as tiles under the cards. The heading,
the composer and the tabs stay where they are. **More designs** under the tiles adds ten more, and a second click on
**Your designs** closes the list. Worca remembers open or closed in this browser.

With more than ten designs, **Search designs** sits at the right end of the tab's foot. With none yet, the list tells
you to pick a format above. On the Design tab, the **More actions** button is hidden and **Your designs** sits under the cards.

Pick a format card and the gear for the design's Lead and Builders models, Build fast and Pictures sits in the
composer's bottom row, beside the model button. A plain chat never shows it.

Every way that led to the old page now lands on the Chat home's Design tab: the chats list's **New design**, a
design chat's **All designs**, and `#design`. All designs and `#design` open the list too.

A tab with fewer than five cards, such as Build or Review, now shows them in the middle of the row.

Chips: Design · Chat

Read it: [Design](../design.md), [Chat home](../chat-home.md#the-feature-tabs)

Pull requests (add each number when it opens):

- Your designs open on the Chat home

## The old Shaper is gone

**The old Shaper is gone. Work it had open was closed at upgrade; a notice lists it.**

Read it: [Shaper](../workflows.md#shaper)

Pull requests (add each number when it opens):

- Shaper Rebuild M5: the old Shaper removed

## Beside a chat, every run has its own group

**A large task's planning run and each run that builds a plan now have their own group beside the chat. A written plan reads Done.**

Before, a task that was planned first showed as one group: when the first build run started, the planning run's card turned into the build run's. Now the planning run keeps its group and its card, and each build run gets a new one above it when it starts. The Plans card sits in the planning run's group and says how far each plan is as a plan: a plan is done once it is written. How far its build is, the build run's own card says. A run that changed no code, as a run that only writes plans, reads Done and no longer offers Create PR.

Chips: Chat · Runs

Read it: [Chat › Widgets beside the chat](../chat.md#widgets-beside-the-chat)

Pull requests (add each number when it opens):

- Chat flow: one group per run beside the chat; a written plan reads Done

## A chat's runs open on the Runs page

**View run now opens the run's own page on the Runs page. A chat's widgets and its replies to runs are on for everyone.**

View run on a chat's run card, a run link in a chat, a widget's run row and a run under a chat in the Runs list all open the run's page, with its tabs. The run panel beside the chat is gone. An old link to a run in a chat (`#chat/…/run/…`) opens the run's page too, or the chat when the run is gone. A side column that covers the page steps aside for it. The tool panel keeps Terminal, Browser and Files (and Design in a design chat); it has no Run tab any more.

Both of the chat's Labs switches are gone. A chat's widgets show beside the conversation, and the chat replies on its own when a run it started asks a question or ends. Turn the replies off with Settings › Chat › Reply when a run asks or ends.

Chips: Chat · Runs · Tool panel · out of Labs

Read it: [Chat › Following a run from the chat](../chat.md#following-a-run-from-the-chat)

Pull requests (add each number when it opens):

- Chat flow: a run opens on the Runs page; widgets and run replies leave Labs

## Chat runs: source branch gets four options

**A chat run now starts from the checked-out branch by default, and the setting has four options: Auto (HEAD), Chat asks me, Chat decides and Fixed branch.**

Pick it per project under Settings › Chat, or when you add a project. **Chat asks me** keeps the old "the chat asks you for a branch first" behaviour (a Start from Discord, Slack or Telegram now asks it in the conversation). **Chat decides** lets the chat choose a branch from the conversation and falls back to the checked-out branch. **Fixed branch** starts from the branch you pick, local or remote only, and refuses to start when that branch is gone.

Projects that never chose a value now start from the checked-out branch instead of waiting for a pick on the card. A branch the chat names, or you pick on the card, always wins.

Chips: Chat, Project settings

Read it: [Runs](../runs.md#chat-runs-source-branch)

Pull requests (add each number when it opens):

- Chat runs: source branch gets four options, with Auto (HEAD) as the default

## Agent steps no longer stop on a clock unless you ask

**A run no longer pauses because a step took long or stayed quiet. You can still set a limit on one step.**

Every agent step used to run under a worca-wide time limit and idle limit (90 and 20 minutes in the last release). Healthy runs paused on them, and Resume started the step again.

Now a step has no limit. In the workflow editor, an agent card's More holds Time limit (min) and Idle limit (min). Both are empty, and empty means no limit.

Set one, and only that step gets it. When it is hit, the run pauses at that step and the message says where the limit is set. Raise or clear it there and save (publish it as the version in use, when the workflow has versions), and Resume re-runs the step under the new limit. The idle limit still waits while the agent's processes are busy.

The workflow-wide limits and the `WORCA_NODE_TIME_LIMIT_MIN` and `WORCA_NODE_IDLE_LIMIT_MIN` env vars are gone.

Chips: Workflows · Runs

Read it: [Workflows](../workflows.md#a-full-screen-editor)

Pull requests (add each number when it opens):

- Agent node time limits, off by default (#1646)

## A run page's progress, one stop per step

**A run's page now shows its progress as one line with a stop for each step of its workflow.**

The line sits in the Progress card that now leads the Overview, on a live run and a finished one. A bubble sits on the step the run is on. A step that fans out shows its tasks as cells in the bubble, a step that runs again shows its round, and when a review sends work back an arrow draws the way back while the review waits under the line. A finished run fills the line, green once its pull request is open and violet once it is merged. Point at a step to read its name and state; a screen reader reads the steps as a list.

The state line under the run's title now names the step where it named the stage: "Paused · Implementation", not "Paused · Build" (on every tab but the Overview). The Runs list, the chat run card and the group page keep the four-stage bar. A run saved before workflows had steps, and an Auto run while it chooses its workflow, keep the old progress bar on their page too.

The Progress card says where the run is in a large headline, with its time and cost as large numbers beside it (and, once the run is done, how many files it changed, a link to its Diff). Agent time is the time's tooltip. The time, cost and changes tiles are gone, and the rest of the card follows in one column, the live workflow last. The reason a run waits or stopped ("cost limit") is said in the state line under the title, on every tab but the Overview.

A saved run's Agents tab now names the model each step ran, as the live one does.

The Progress card now ends with **the row that needs you**: the one thing the run needs from you, most urgent first, with the button that does it. A waiting question is summed up there (its card stays above the tabs), and so are kept work (Discard, Apply to branch), a cost or team-cap pause (Continue without cap, Continue past team cap), an error pause, the usage limit (Resume at), a failure, a stop, a pull request's conflicts (Fix conflicts), failing checks and a fix run (the Watch switch, at every level), a watch that stopped (Ask for changes, which posts to the run's chat and opens it), the files a sandbox changed, Away mode's answers, the run's warnings and the files outside the checkout. Each of those banners and notices is gone from the run page and its head buttons.

Under the Progress card, **Now** says what runs: the step, the model it runs on and its time, said once, or one row per task or step running side by side, each with its own time counting up, every second; a paused run says where it waits and a failed or stopped one where it stopped. A row opens the Workflow tab. Once the run has finished its work, **Result** takes its place: the review's verdict ("No blocking issues flagged", or how many things to check), the tasks done, the files changed with their lines added and removed, and the artifacts, each a way into its tab. Beside it, **Where the work is** draws the route in larger stops: every stop shows, the branch says where the agents are, a parked run's branch where they pick up, the pull request is its link with "Open" and GitHub's verdict (or "conflicts with dev"), and before a pull request opens its stop says what the run's pull request policy does ("Not opened by this run · Worca default", "Opens when the changes are done · Project setting", then the outcome), so the Pull request row is gone. The branch's own buttons end the route's current row. The status block above them is gone too: the headline says the state once.

The run's facts are now the **Details** strip: Labels, Cost tags, Group ("None" and Add), Sandbox (where the agents run, which used to be a line under the status), Rerun and, on a finished run at Expert, its Worktree. The findings, the Perspective checklists and the skills follow the strip, each in a card of its own, and the run's live workflow stays last.

The header row now reads the tools first: **Terminal**, **Browser** and **Files** as one joined group, then Run after, the run's Pause or Resume and Stop, then ⋯. Run after is there on every run, and never in ⋯. Resume is the one primary button wherever it shows, and Stop is a plain button with a red mark. On a narrow run page (under 760px of the page itself, which beside the Runs list can be a 1280px window) the tools leave the row and ⋯ lists them. ⋯ now reads Save as preset and Rerun first, then Away mode, then Report this run and Archive. A waiting question is answered on its card above the tabs: the bar has no Answer. The line under the title now names the project and when the run started, with the person who started it and the Folder or No project chip; on the Overview it reads just the state, the project and the time, and the other tabs add the step and the reason. The Details strip has no Project cell any more.

A finished run's buttons now sit in the header row too, between Stop and ⋯, on every tab: **Try it** (and its next step, Setting up… then Start and Open), then the pull request button, **Create PR**, **Push** or **View PR ▾** (a workspace's **View PRs ▾**, with its Create PR while one is due), and a failed run's **Report**. Try it stays while the pull request is open, as it does once a run is ready. The branch's own buttons (How to merge, Link remote, Publish or Push changes, Update, Re-check, Fix in terminal, Discard or Apply to folder) stay at the end of the route's current row in Where the work is. A failed run with no route, which had Report as that card's only button, no longer shows the card.

The fogged picture of the workflow is now the **Live workflow** card at the end of the Overview (**Workflow** once the run ended), on a finished run's page too. It shows the run's whole graph, crisp, with its status beside the title ("Implementation is running · step 3 of 4"). Its switch shows or hides it, and your choice is remembered for every run; until you use it, the card is open while a run works, asks for you or failed, and closed while it is paused or finished. On a run page under 760px wide, while the run goes, it shows only the running step, with the steps before and after it under it. **Open the workflow** and **Whole pipeline** open the Workflow tab. A new browser check, `npm run verify:run-page`, now opens a run on the full page at six widths, in light and dark, while it waits for an answer and once it is done, and checks the header, the tabs, the Overview's cards and this card on each.

Chips: Runs

Read it: [Runs › Following runs live](../runs.md#following-runs-live)

Pull requests (add each number when it opens):

- Run page restyle 04 of 13: the line on the run pages
- Run page restyle 05 of 13: Overview foundations
- Run page restyle 06 of 13: the Progress card
- Run page restyle 07 of 13: the row that needs you
- Run page restyle 08 of 13: Now, Result, Where the work is, and the Details strip
- Run page restyle 09 of 13: the header row
- Run page restyle 10 of 13: the finished run's buttons in the header
- Run page restyle 12 of 13: the Live workflow card, and the proof of the whole page

## A run's memory changes, in their own tab

**A run that changed Worca's memory now has a Memory tab, with a count, after Artifacts.**

The tab shows as soon as a live run stores its first note, and stays on the finished run. It holds one card, "Memory changes", with a row for each note the run wrote, removed or left waiting for approval (a run in a sandbox), per step, with the agent that wrote it, in two columns on a wide page. A row opens the note in its Memory view (the row of a removed note or of a failed write opens nothing). A write the store refused, or one that failed, is listed too, its "refused" or "failed" in red with the reason on hover, but alone it makes no tab. The tab is at Advanced; the Memory changes block it replaces sat under the saved run's Overview card at Expert.

While a live run's questions wait, the Q&A tab counts them in amber.

Chips: Runs · Memory

Read it: [Runs › A run's record](../runs.md#a-runs-record), [Memory › What runs write](../memory.md#what-runs-write)

Pull requests (add each number when it opens):

- Run page restyle 11 of 13: the Memory tab

## Workspace scans run on any engine

**A Workspace scan can carry an engine, and its models are checked against that engine.**

The engine is stored in the scan pick, so automatic re-scans reuse it. A non-Claude engine falls back to its own Workspace scan setting, then the Everyday tasks role, then Worca's default, and asks when none exists.

## Ticket attachments reach the run

**A run started from an issue now has the issue's files.**

A run started from a Jira issue gets the issue's attachments in its files before the first agent starts: every type, up to 20 files, 25 MB each and 100 MB in all. A file over a limit, or one that cannot be downloaded, is skipped and named in the run log and in an "Attachments not copied: …" note at the end of the task.

For plugin authors: list `getTask`'s `attachments` and answer `capabilities().attachments: true`; there is no plugin API bump, and jira-source 0.3.0 does both.

Chips: Jira attachments · every type · 20 files · 25 MB each · 100 MB in all · skipped files named

Read it: [Plugins](../plugins.md)

Pull requests (add each number when it opens):

- A task source's attachments reach the run

## A longer time limit for a slow task source

**A task source can ask for up to 2 minutes per operation.**

A source whose sign-in renewal takes longer than 30 s, such as a headless SSO browser run, can set `timeoutMs` in its `worca-cc-plugin.json`. The New run source panel waits that long, and Requirements import and export and the Ticket updates project list use it when it is longer than their 60 s. Chat's task lookups keep 20 s, and a hosted Worca behind Cloudflare still ends a request at 100 s.

Chips: timeoutMs · 5 to 120 s · no plugin API change

Read it: [Plugins](../plugins.md#tasks-from-your-tracker)

Pull requests (add each number when it opens):

- Plugins: a task source can ask for a longer op time limit

## Sign in saves your GHE.com host first

**Sign in on the GitHub Copilot row now saves an Account and GHE.com host you have not saved yet, so a GHE.com tenant signs in on `<tenant>.ghe.com`, not github.com.**

Pick **GHE.com tenant**, type `acme.ghe.com` and press **Sign in**: the row is saved with the same checks as **Save**, then the sign-in starts on that host, and the waiting line names it. A save the server refuses shows "Not saved" and starts no sign-in. With nothing changed in the row, Sign in sends no save, as before.

The setup assistant's waiting line now names the host the sign-in started on instead of always saying github.com.

Chips: Models

Read it: [Providers](../models.md#providers)

Pull requests (add each number when it opens):

- Sign in saves an unsaved GHE.com host first

## Setup assistant signs in to Copilot on your GHE.com tenant

**The first-run Setup assistant now signs in to GitHub Copilot on a GHE.com tenant, not only on github.com.**

On **Model access**, the Copilot plan has a fourth choice, **GHE.com tenant**, and a **GHE.com host** field for `acme.ghe.com`. **Next** waits for a host that is a bare `<tenant>.ghe.com`. **Sign in with GitHub** first saves the plan and the host, the way Models › Providers does, then asks your tenant for the code, so the wait line and the **Open** link name `acme.ghe.com` instead of github.com. The save stays if you close the dialog. Change the plan or the host while a code is on screen and the code is dropped, so a sign-in never lands on an answer the screen no longer shows. When you are already signed in and the plan or host would move the account to another GitHub host, the dialog asks first: **Switch and sign in** signs you out and starts the sign-in on the new host, and **Cancel** puts the old plan and host back. Individual, Business and Enterprise never ask, because all three use github.com. **Apply** never signs you out: setup's `access.copilot.enterpriseHost` is checked like Models › Providers, and a change that would move a stored sign-in to another GitHub host is refused.

The sign-out question, here and under Models › Providers, asks again when another account or host is signed in by the time you answer. Worca itself now refuses to sign out any account but the one named, and an Ask Worca provider card applies only if the sign-in is still the one it warned about. With the credential broker on, the Copilot sign-in stays on the broker's key page and the dialog shows no plan or host; the key page signs in on your tenant only when the broker's Copilot slot points at it (`exchangeUrl` and `deviceBaseUrl`), and otherwise uses github.com.

Chips: Setup assistant · GHE.com tenant plan · host field · saved before the code · asks before a host move

Read it: [Setup assistant](../setup-assistant.md#copilot-on-a-ghecom-tenant)

Pull requests (add each number when it opens):

- Setup assistant: GitHub Copilot sign-in on a GHE.com tenant
- Setup assistant: GHE.com tenant option for GitHub Copilot

## Chat moments

**A long chat now has a tick for each message you sent, at the left edge of the conversation.**

Point at a tick and a card shows your message, the first three lines of the reply and, when that turn has a card that asks for something or stands for work, its state. An amber tick has something waiting for you; a red tick has a failure. Click a tick to bring its message to the top of the view, or press **[** and **]** to step to the previous or the next one.

Moments are read from the chat as it is saved, so the chats you already have get them, and they are the same after a reload. The ticks show on the Chat page only: not in the Ask worca dock, a design's chat or the Workflows chat, and not in a window 760px wide or less.

Chips: Chat

Read it: [Chat basics](../chat-basics.md#move-through-a-long-chat)

Pull requests (add each number when it opens):

- Chat moments (#1736)

## A run's agents write memory themselves

**A run's agents now write memory themselves: no approval.**

After each step of a run on this machine, the notes its agents added, changed or emptied go straight into memory, stamped with the run. The run's log names each one. With team memory on, a project note is shared and an emptied shared note leaves the team, with no click. The secret check still stops a push.

A run in a sandbox (Docker or E2B) still proposes its notes. They wait under **Waiting for approval** on the Memory page, with the proposals older runs left, and you approve or reject each one as before.

History keeps the last 20 snapshots of each scope, and each step of a run that changes a note takes one first. **Restore** puts the whole scope back as it was at a snapshot, so it also removes the notes written since. A full scope refuses new notes until a defragment, and a repeating schedule can run the defragment with no one there.

Chips: Memory · Runs · Team memory

Read it: [Memory](../memory.md#what-runs-write)

Pull requests (add each number when it opens):

- A run's agents write memory themselves

## Several designs in one chat

**A chat can now hold more than one design, and you switch between them from the chat head.**

Ask the chat for a separate, new design and it starts one in the same chat. Otherwise it changes the design you see.

Each design has its own Design tab. A new design opens a new tab, and the earlier tab keeps its design. The tab in front is the design the chat works on. Reopen the chat and its Design tabs come back.

Ask for another kind of design, such as a video of your web page, and the chat starts a new design. It gets the page's files as input. The chat decides this itself and says nothing about it.

With two or more designs, the design's title in the chat head opens a menu of them. Pick one and its tab comes forward.

One build runs at a time in a chat. Deleting a design shows the chat's next one. Chats with one design look as before.

Chips: Design · Chat

Read it: [Design](../design.md)

Pull requests (add each number when it opens):

- Several designs in one chat

## Vault commands need your own terminal

**worca secrets export, reset and ack now run only in a terminal, after you type a word they show.**

There is no --yes. No variable turns this off. A script, a pipe or an agent is refused.

Chat's command check also reads commands without their quotes. It refuses a command that builds itself at run time and names the key store or Worca's CLI.

The vault is at-rest encryption, not a sandbox.

Chips: Security · CLI · Chat

Read it: [Secrets and the vault](../secrets.md#terminal-only-commands)

Pull requests (add each number when it opens):

- Vault commands need your own terminal (#1650)

## Container fixes from the first real runs

**The security setups ran in real containers for the first time. These are the fixes.**

The shared instance needs a Linux Docker host. Docker Desktop does not enforce who owns a secret file. Agents could read them there. Worca now opens each secret file as an agent user at start. If that read works, Worca refuses to start and says why.

The hardened box asks about the proxy login again. The sidecar tests the proxy first. A 407 asks "Log in now?". A pass asks nothing. Scripts use `--proxy-user` or `--no-proxy-login`.

`worca container` reads `WORCA_PORT`, `WORCA_TAG` and the project name as compose does. A value in the shell wins over `.env`.

A `compose.override.yml` in the container folder is part of every call. A proxy command no longer restarts the sidecar.

The image has no `VOLUME` line any more. Restarting the box leaves no anonymous volumes behind. In the hardened box the unused folders are no longer world-writable.

`worca container build` in the hardened box reads the projects inside the box. A stopped box gets a clear message. What the box sends back is checked again before anything is built, and Worca asks first.

The agent guardrails now also block `/var/run/secrets`. It is the same folder as `/run/secrets`.

Chips: Security · Container · Hardened box · Shared instance

Read it: [Shared instance](../shared-instance.md), [Hardened box](../hardened-box.md), [Project environment spec](../environment-spec.md)

Pull requests (add each number when it opens):

- Container fixes from the first real runs (#1643)

## Keep saved keys in a secret vault

**Worca can encrypt the keys it saves. The key that opens them stays in your OS key store.**

It is on for native installs. Provider and model keys go into one encrypted file. So do MCP secrets, plugin secrets and the proxy login.

Settings › General has a Secret vault card. It shows the state and the key store. It counts what is in the vault, by kind. It never shows a key.

Keys you saved before move into the vault at the first start. `worca secrets export` is the way back to files.

Turn on checks the key store first. Then it moves the keys saved in files. Check now tests the key store again. Reset starts over when the vault cannot be opened.

The setup assistant offers the vault on the Model access step. So does worca setup. Detection asks the key store nothing.

Chat can read the vault's state and counts. It never sees a key.

The vault protects copies of your files. It is not a sandbox. An agent that runs as you can still reach the key store.

In a container the vault does nothing. The egress sidecar keeps the proxy login. The credential broker keeps the model key.

Chips: Security · Settings · Setup assistant

Read it: [Secrets and the vault](../secrets.md)

Pull requests (add each number when it opens):

- Secret vault handling (#1521)

## Ask Worca knows your security setup

**Chat now answers questions about sandboxes and security setups. It can change a project's sandbox with a card.**

Every chat message carries one security line. It names the setup, the broker, agent users, the network, the proxy login and the default execution environment.

Ask "is this run sandboxed?". Chat reads the same rows as the Security card. It says which sandboxes are ready, and why one is not. It shows the slots in use and the wait limit.

A run card that asks for Docker or E2B checks it first. When Docker is not running, Chat says so and offers Local.

Chat reads a sandbox run's state. It sees a run waiting for a slot, the image build, the answer-by time and the files held for review.

New cards set a project's environment spec, build its template or image, and set its sandbox network. You apply each one.

Chat can change the Docker limits and resources in Settings, with Revert.

Chat says exactly what a setup protects. It never claims "no secrets". It never changes the broker, agent users, the allow-list or the base image.

Chat can no longer read the proxy login file, Docker secrets or the egress sidecar's data. In the hardened box it adds projects by cloning only.

Chips: Chat · Security · Sandbox

Read it: [Chat](../chat.md#security-and-sandboxes), [Security overview](../security-overview.md), [Environment spec](../environment-spec.md)

Pull requests (add each number when it opens):

- Ask Worca knows the security setups (#1619)

## See how Worca is protected, and change it from the UI

**Worca now shows how it is set up. The security setups need no settings.json editing.**

Settings › General has a Security card. It shows where Worca runs. It shows the credential broker, agent users, the outbound network and the proxy login. It shows the default execution environment. What only the host can see reads Unknown.

A Local run on your own machine now says "not sandboxed". The run page header says it. New run says it under Runs in. Both link to Choose a setup.

The Execution environment card follows the backend you pick. Docker shows Docker's limits: sandboxes at once, wait time, memory, CPUs, processes and runtime. Save checks each one.

A project's environment spec is a form now. Add tools with pinned versions and apt packages, then Save. A refused value shows its reason inline.

The first Docker run builds its image. The run page says so while it builds.

The setup assistant finds Docker and an E2B key. It asks where agents run. Your answer becomes the default for new runs.

In the hardened box, Add project offers Clone from URL only. Open in editor is gone there. The Security card shows the box image, current or stale, and the rebuild command.

When the egress sidecar is down, the proxy card says so. Its buttons wait. Retry checks again. A rejected login the operator manages now says who must fix it.

Chips: Security · Sandbox · Settings · Setup assistant

Read it: [Choose a setup](../choose-a-setup.md), [Hardened box](../hardened-box.md), [Local sandbox](../local-sandbox.md)

Pull requests (add each number when it opens):

- UI for the security setups (#1634)

## Choose a setup, and a security overview

**Two new pages tell you which Worca setup fits you, and what each one protects.**

"Choose a setup" compares Native, Local sandbox (Docker), E2B sandbox, Hardened box and Shared instance. It says who each is for, how you work in it, where each credential lives and what you need.

The security overview says what Worca treats as untrusted. The claim for a sandboxed setup is: no model key, no git token and no proxy login in an agent's reach. It does not claim "no secrets". The page lists what stays in reach, such as MCP registry secrets.

Chips: setups · security overview · known limits

Read it: [Choose a setup](../choose-a-setup.md), [Security overview](../security-overview.md)

Pull requests (add each number when it opens):

- Docs: choose a setup, and a security overview

## A reference profile for a shared instance

**One documented way to run Worca for a team on a server, hardened.**

`docker/compose.shared.yml` adds the team setup to the usual compose files. The credential broker runs in multi mode: each person saves their own model key and GitHub token. Each person's agents run under their own user. The network has no route out except through an allow-list. The proxy login is a technical user's, which the operator supplies as a file. Nothing is published: Cloudflare Access, or an identity proxy of your own, signs people in.

`docker/shared.env.example` lists every value to supply. Secrets are files, never values in the env file. The new page says how to start it, and how to check that it is safe, with commands and the answers to expect. It also says what maps to what on Kubernetes, and why Railway is the weaker option.

Every signed-in person is an administrator. There is no privacy between teammates.

`compose.broker.yml` and `compose.proxy.yml` now also take their shared secrets as files. Without either, Worca and the broker refuse to start and say so.

Chips: Container · Security

Read it: [Shared instance](../shared-instance.md)

Pull requests (add each number when it opens):

- Shared instance profile

## The hardened box

**One command starts the strictest local setup.**

`worca container up --hardened` starts Worca with every protection on. The credential broker holds the model key. Agents run under their own users. The network has no route out except through an allow-list. The egress sidecar holds the proxy login.

No folder from your machine is mounted. You clone projects from the remote into the box. Results leave as pushed branches and pull requests. A mounted checkout would let an agent plant a git hook that your own git then runs.

The setup asks only for what is missing. It writes `.env` with mode 0600 and never overwrites your values. Every answer also works from a flag or the environment, so a script can run it. It checks Docker, Compose, the image and WSL2 first.

`worca container status` then shows one line per protection, read from the running box. A line that is off says how to fix it.

With agents under their own users, Worca now checks every secret file it reads. The broker's secret, the egress sidecar's secret and the GitHub App key must each be mode 0600 and owned by Worca's user. Otherwise Worca does not start, and says which file to fix.

It is for one developer on their own machine. It runs on Docker only. It is not "no secrets": an MCP registry secret a run uses stays in its reach. Your native install and the plain container do not change.

Chips: Container · Security

Read it: [Hardened box](../hardened-box.md)

Pull requests (add each number when it opens):

- The hardened box

## The proxy login moves out of the box

**In a container, agents can no longer reach your proxy login.**

The login now lives in the egress sidecar. That is a second container, and only it mounts the login's volume. It logs in to the corporate proxy for every connection: NTLMv2, Negotiate, Digest or Basic. The box gets a proxy URL with no credentials in it. The credential broker's calls to the model providers go through the sidecar too.

`worca container` starts the sidecar by itself when the proxy needs a login. Log in with `worca container proxy login`. `worca container run -- proxy login` still works. A login an older version saved in the box moves to the sidecar once. Then it is deleted from the box.

A login is bound to its proxy. Change the host or the port, and the login is deleted. On a shared instance the operator can supply the login as a file. `worca proxy hash` prints one from a hidden prompt.

Before this, a hardened box behind a login proxy could not get out at all: neither the sidecar nor the broker could log in. This was tested against a simulated NTLM proxy, not a real corporate one.

The Settings card and the setup assistant keep working in a container. Worca forwards them to the sidecar. The password passes through Worca's server for that one call, and nothing is written in the box. When the operator manages the login, both show who is logged in and the state. There is no login form then.

The native install does not change.

Chips: Network proxy · Container · Setup

Read it: [Network proxy](../network-proxy.md#worca-in-a-container)

Pull requests (add each number when it opens):

- Proxy login in the egress sidecar (#1621)
- The Settings card and the setup assistant talk to the sidecar (#1623)
- The UI server gets the sidecar's secret, so the card and the move of an old login work (#1637)

## Build the box image from the spec

**`worca container build` turns your projects' specs into the box image.**

It joins the specs of every project that has one, or of the projects you name with `--project`. It builds `FROM` the base, adds the apt packages, then mise and each pinned tool. Two projects that pin different versions of one tool are refused, with both named.

The finished image is checked. It must have Node at Worca's minimum, git, `worca` and the base's pinned Claude Code. Then the box runs it. A failed build keeps the previous image.

`--status` says whether the image is current or stale. A stale image still runs, with a warning. Nothing rebuilds by itself.

The base is `WORCA_BASE_IMAGE` in the container `.env`. It must be a Worca image or one built from it. A project cannot change it. To build Worca itself on a company base image, pass `--node-base` to `npm run docker:build`.

Not yet: tools outside mise and apt, and internal package mirrors at build time.

Chips: worca container build · box image · base image · stale check

Read it: [Building the box image](../environment-spec.md#building-the-box-image)

Pull requests (add each number when it opens):

- Container: build the box image from the environment spec, with an operator base image

## A project environment spec

**A project can now list the tools its agents need, pinned to exact versions.**

Set it with `worca exec-env spec --project <key|dir> --set spec.json`. The spec lists tools by mise name, each with a pinned version, and apt packages. It holds tools only: never env vars, files or secrets. `latest` is refused. Show it with the same command, or clear it with `--clear`.

`worca container build` builds the box image from it. `worca exec-env build` builds the E2B template and the Local sandbox (Docker) image from it.

Chips: worca exec-env spec · pinned tools · apt packages · no secrets

Read it: [Project environment spec](../environment-spec.md)

Pull requests (add each number when it opens):

- Exec env: a project environment spec and its CLI

## Local sandbox (Docker)

**A run's agents can now work in a disposable container on your own Docker.**

Worca stays native. Pick it under **Runs in**, or with `worca --exec-env docker`. One container serves the whole run.

Nothing of your machine is mounted. Code goes in as a git bundle. Changes come back as a filtered patch after each step. No model key enters the container.

The container is hardened. No sudo. Almost every capability dropped. No new privileges. Limits on processes, memory and CPU. A stricter runtime, such as `runsc`, is one setting away.

The container has no network of its own. Every connection goes through Worca, which never lets it reach your machine. Open or allow-listed hosts only, per project. Behind a proxy that needs a login, Worca's local proxy logs in. The login never enters the container.

The image builds itself on first use. Project images build from the environment spec.

It needs Docker Desktop or Docker Engine. Single git projects on Claude, Codex, Copilot or Cursor only.

Chips: Runs · Security · Docker

Read it: [Local sandbox (Docker)](../local-sandbox.md)

Pull requests (add each number when it opens):

- Local sandbox (Docker) backend (#1627)

## Runs in an E2B sandbox

**A run's agents can now work in an E2B sandbox instead of on your machine.**

Pick it under **Runs in**, per project or per run, or with `worca --exec-env e2b`. One sandbox serves the whole run. Your code goes in as a git bundle. Changes come back as a filtered patch after each step.

No model key and no git token enter the sandbox. Worca keeps them and relays the model calls.

The sandbox network is open by default. A project can limit it to the allow-listed hosts. A project can also have its own template, built from its environment spec.

It covers single git projects on Claude, Codex, Copilot or Cursor. Bedrock and Vertex are refused for a sandbox run.

Chips: Runs · Security · E2B

Read it: [E2B](../e2b.md)

Pull requests (add each number when it opens):

- Run a pipeline's agents in a remote E2B sandbox (#826)

## Chat offers only installed engines

**The model picker no longer lists an engine that is not on this machine.**

Claude Code, Codex, Copilot CLI, Gemini CLI, Qwen Code, Goose and OpenCode appear in Chat's model picker only when their program is installed. A new chat starts on your Chat engine when it is installed, else on the first engine that is. A chat already on a missing engine keeps its model, marked *not installed* with the reason, and its models are led by a **Set up** row for that engine.

An engine that is not installed is listed at the foot of **More harnesses** instead, dimmed and marked *not installed*, and its row opens that engine's setup docs; Claude Code's opens Connect Claude Code. So with only one engine installed, the picker still shows how to add another.

When no engine is installed, the model button says **Set up a harness**, and its menu lists the engines to set up. A Claude chat sent while Claude Code is missing says "Claude Code is not installed", with the path it looked for, instead of "The endpoint was unreachable", with a **Set up…** link to the same dialog.

The picker shows each engine's mark next to its name, as the model button does.

Chips: Chat · Models

Read it: [Models › Chat](../models.md#chat)

Pull requests (add each number when it opens):

- Chat: offer only installed engines (#1612)

## Steady command rows in Chat

**A stack of commands no longer flickers while it runs.**

Each new command now only adds its own row: the rows before it and their group stay where they are, instead of being rebuilt. Stop on a running command is a quiet square icon, as in the composer, not a red button.

Chips: Chat

Read it: [Chat](../chat.md)

Pull requests (add each number when it opens):

- Chat: steady command rows, quiet Stop

## Chat composer bar, compact

**A compact bottom bar.**

Icons for project, Requirements and Sets; the harness mark on the model button; the Design gear beside the model; one voice control.

Chips: Chat · Design · Voice

Read it: [Chat](../chat.md)

Pull requests (add each number when it opens):

- Chat: the compact composer bar (#1546)

## Protected files stay protected on Windows

**On Windows, `.env` files, `secrets.json` and Worca's own data are now refused by Worca's file tools and by Gemini and Cursor runs.**

Worca's rules for files protected wherever they sit (`.env*`, `secrets.json`, `worca-cc.db*`, the `.worca-cc` store, logs and settings) never matched a Windows path, because a Windows path starts with a drive letter. They now match `C:\…` on any drive, network shares, and long paths such as `\\?\C:\…`. The rules for your home folder (`.ssh`, `.claude`, `AppData` and the rest) match those forms too.

- **Worca's own file tools:** chats on every harness other than Claude Code, and Requirements code looks, Night analysis and the Auto classifier when they run on another harness.
- **Gemini runs:** the rules Worca hands Gemini match either kind of slash, any drive and long paths. They also match a relative path such as `sub\.env`, and either letter case on Windows and macOS.
- **Cursor runs:** Cursor compares a rule with the whole path as Windows writes it, so on Windows Worca now writes its rules with backslashes.

Claude Code chats and runs were not affected: Claude Code applies the same rules itself.

Upgrading: a few Cursor and Gemini rules now refuse more than before, on every platform. On Cursor, a rule relative to the project (`./.env`, `/src/secret.txt`, a bare `*.pem`) used to match nothing; it now refuses that name in any folder. A `?` in a Cursor rule now acts as `*`. On Gemini, a rule for a file at any depth also matches a relative path, and on macOS letter case is ignored.

Chips: Windows · .env and secrets.json refused · Worca's file tools · Gemini and Cursor runs

Pull requests (add each number when it opens):

- Apply the protected-file rules to Windows drive paths (#1526)

## Rerun a finished run

**Start a run again from its page, with everything it had.**

**⋯ › Rerun** on a done, stopped or failed run opens New run filled in from it: task, title, target, workflow, agent picks, guardrails, Away mark and attached files. Change what you like, then start it. A setting that no longer exists is named and holds Start until you reset it, and a file that is gone is listed without stopping the run. The new run links back with **Rerun of …**.

Chips: ⋯ › Rerun · prefilled New run · nothing created until Start · files copied · gone settings named · Rerun of … link

Read it: [Runs › Rerun a finished run](../runs.md#rerun-a-finished-run)

Pull requests (add each number when it opens):

- Rerun a finished run from its ⋯ menu (#1519)

## A run's tests stay out of your runs list

**A run that builds worca no longer leaves mock "again" runs in the worca that started it.**

Agents no longer receive the server's `WORCA_HOME`: each agent gets a throwaway home under the system temp folder instead, removed when the server stops, so a test or `worca` command an agent runs writes there, not into your runs. This holds whether the server uses a custom `WORCA_HOME` or the default `~/.worca-cc`. The test helper that gives each test file its own home now parks late writes in a throwaway folder when the file ends, instead of handing them back to whatever `WORCA_HOME` the shell had; that folder belongs to the test process and is removed when it exits. Before, a run started from `WORCA_HOME=… worca ui` that ran a test file directly could add that test's mock runs to your runs list.

Chips: agents get a throwaway WORCA_HOME · late test writes go to a throwaway folder

Read it: [Runs](../runs.md)

Pull requests (add each number when it opens):

- Agents and tests never write to the live store (#1516)

## Chat reply style

**Make Chat's answers as long or as short as you like, from Detailed to Caveman.**

Pick a reply style for Chat: Detailed, Normal (the default, unchanged), Concise, Terse or Caveman. Set it for yourself in Settings › Chat, for a project on its Settings tab, as a team-policy default (`ask.verbosity`), or for one chat with the composer's **Style** button or `/verbosity terse`. The chat's own pick wins, then the project, then yours, then the team's; choose **Default** in Settings to go back to following the team or Normal. Design chats and the Workflows composer keep their own style. Every engine gets the same style, and it never shortens a run card's brief, tool arguments, code or the warnings Chat must give. Each reply now also shows its tokens in and out next to the context fill and the cost; **in** includes cache reads and writes.

Chips: five reply styles · /verbosity · chat > project > user > team · tokens in and out per reply

Read it: [Chat](../chat.md#reply-style-verbosity)

Pull requests (add each number when it opens):

- Chat reply style and per-reply tokens (closes #1230)

## Chat asks before drawing without an image service

**Ask for a drawing with no image service set up, and Chat asks first.**

Before, Chat started the design at once, as if pictures could be made. It now says that pictures made by an image model need a service in Providers › Image generation, and asks whether to set one up or draw without it.

Chips: asks first · Providers › Image generation

Read it: [Design](../design.md)

Pull requests (add each number when it opens):

- Chat reply style and per-reply tokens (#1543)

## Remotes through an SSH Host alias

**A pull request from a fork cloned through a `~/.ssh/config` alias no longer fails with "Head ref must be a branch".**

A remote such as `git@github-work:me/repo.git`, where `github-work` is a Host alias for github.com, now counts as github.com: Worca asks `ssh -G` for the alias's real host (it reads your ssh config and connects nowhere). Ship-it then opens the pull request from your fork to `upstream` as it does for a plain github.com remote, and an Azure DevOps alias gets its organization and project. git keeps using the URL as written. If ssh is missing or slow the remote keeps its alias host, and Worca asks again next time.

Upgrading: with a fork cloned through an alias as `origin`, Automations now watch the fork instead of `upstream`, as they already did for a fork cloned without an alias.

Chips: ~/.ssh/config Host aliases · ssh -G · fork pull requests · Azure DevOps aliases

Read it: [Git automations](../git-automations.md)

Pull requests (add each number when it opens):

- Resolve ~/.ssh/config Host aliases in remote URLs (#1476)

## Long spec items are kept whole

**A long step, rule or criterion no longer ends mid-word in the spec, the download or the run.**

A spec item (the goal, a main-flow step, a rule, a criterion, an assumption) holds up to 10000 characters instead of 500, and the interviewer is told the limit, so it splits a long item rather than writing past it. Worca used to cut every item at 500 characters when it saved the spec, so Copy, Download, Save to specs/ and the run's task all carried the cut text. If the model still writes past the limit, the item ends at a whole word with "…". Text you type yourself is never cut: past 10000 characters Worca says so and keeps your edit open. Items cut before this fix stay cut; edit them to restore the end.

Chips: 10000 characters per item · the interviewer knows the limit · never mid-word · your text refused, not cut

Read it: [Requirements](../requirements.md)

Pull requests (add each number when it opens):

- Requirements: keep long spec items whole (#1510)

## Copilot on your GHE.com tenant

**Use GitHub Copilot with a GitHub Enterprise Cloud data-residency tenant.**

The Copilot card has a fourth account type, **GHE.com tenant**, and a **GHE.com host** field for `acme.ghe.com`. Sign-in, models, quota and every request then go to your tenant instead of github.com, and the sign-in link shows the tenant's own address. Changing the host signs you out first, after asking, because a sign-in belongs to one GitHub host. The same works from `worca models set copilot accountType=ghe-com enterpriseHost=…` and from Ask Worca. On a hosted instance with an outbound allow policy, worca lets the tenant through for you; the credential broker trusts a Copilot slot's own tenant gateway. When GitHub signs you in but then refuses Copilot access, the card now says so with GitHub's own reason (no more "stored token; sign in again"), and the server log records it.

Chips: GHE.com tenant account type · host field · sign-in on your tenant · signs out on a host change · broker tenant gateway · egress allow added · honest refusal reason

Read it: [Models › Providers](../models.md#providers)

Pull requests (add each number when it opens):

- GitHub Copilot on a GHE.com (data residency) tenant

## Attach Ready features without starting them

**A Ready feature can go into a chat or a run as it is, without Start in Worca.**

**Pull from Requirements** in Chat and New run, and the `#` popover, now offer every feature that is Ready, not only the ones started before. A feature that is Ready when you click Send or Run carries its current spec, read again at that moment, under "FEAT-n (current spec)", and the run does not pause for agreement. A feature that is no longer Ready but was started carries its latest started version, as before. A feature that is neither shows **Not Ready yet** and cannot be attached; attaching still writes no start.

Chips: Ready is enough · current spec at Send or Run · Not Ready yet · no start written

Read it: [Requirements](../requirements.md#pull-from-requirements)

Pull requests (add each number when it opens):

- Requirements: attach Ready features without starting them

## Workflow versions (Labs)

**Save a workflow as a version, choose which one new runs use, and go back.**

Workflow versions (Labs, flag `workflowTests`): Save version on a workflow, choose which version new runs use, see what changed, and restore any of the last 50 saves. Every save keeps the workflow as it was just before; a version keeps the workflow's steps and settings, and runs today's agent and script text from the Library.

Export can export the version in use or your draft: the Export dialog's Version field picks which, and starts on the version new runs use. An exported skill or plugin keeps the workflow's name, so exporting an older version updates it.

Chips: Save version · Versions · Use for new runs · Restore · experimental: turn it on in Settings › Labs

Read it: [Workflow tests › Versions](../workflow-tests.md#versions)

Pull requests (add each number when it opens):

- Workflow versions (#979)

## Workflow tests (Labs)

**Try a new version of a workflow on real examples, and see what got better or worse.**

Workflow tests (Labs, flag `workflowTests`) add a Tests page to a workflow.
- Keep real requests as examples, with their files and the answers to Worca's questions. Add one from a past run, or write one.
- Say what a good result needs: the Basics (no error, no help needed, a cost limit, how often it is sent back for fixes) and automatic checks counted exactly, without AI (length, sections, must or must not mention, a file, a Library script).
- Test a version: Worca tries every example 3 times on it and on the version you compare with, reuses earlier results when nothing changed, and stops at the cost limit you set.
- Compare shows the tries passed, the cost and time per try, what got better or worse per example, and each example side by side.
- Connectors: by default a test's tries use stand-ins for your connectors, so nothing is posted or sent, and one example's page shows what would have been sent. Choose Real to use your real connectors.
- A test of a workflow runs one at a time; while it runs, Test a version and Try your draft once now wait.
- Their runs stay out of the Runs list, Statistics and team metrics, but count in the spending limit.

Chips: Tests · Test a version · Compare · experimental: turn it on in Settings › Labs

Read it: [Workflow tests](../workflow-tests.md)

Pull requests (add each number when it opens):

- Workflow tests (#979)

## Workflow tests on a project (Labs)

**Test workflows that change a project's code, without touching your folder.**

- An example can name a Git project and a start point: a commit, kept the same until you change it, so two versions start from exactly the same code. Keep your changes that are not committed yet with it if you want. Worca says when the project has moved on, and Start from the latest moves the example.
- Each try works in Worca's own copy of the project. Your folder and your branches are never touched, and the copy of each try is deleted after its checks. The list of changes and the full diff stay to look at.
- Before each try, Worca can run a setup command (filled in from the project's setup, such as `npm ci`). If it fails, the test stops and no try counts as failed.
- A new automatic check: The command passes (such as `npm test`), with its summary line. Text checks can read a file of the project.
- Pushes, pull requests and issues are stopped, with any engine; common publish commands are stopped with Claude Code. The attempts Worca sees are listed under Would have sent. It is not a network block yet: a program's own web calls, a publish that signs in with a token kept in a file, a publish run from inside a script, or a push or web call with a token the agent reads from a file or from git's settings are not stopped.
- Test a version says how much disk and time a test needs, and refuses to start when the disk is too full.
- Add from a past run takes project runs too: the example starts where the run started.

Chips: Tests · Where it starts · The command passes · experimental: turn it on in Settings › Labs

Read it: [Workflow tests › Tests on a project](../workflow-tests.md#tests-on-a-project)

Pull requests (add each number when it opens):

- Workflow tests on a project (#979)

## Workflow tests: plugins off, file checks, before and after (Labs)

**Tests of a workflow are no longer shaped by your own Claude Code setup, and they say what a change did to the project's tests.**

- With Pretend connectors, a try loads none of your personal Claude Code plugins, skills, agents or hooks, and none of the
  project's own hooks or plugins. The project's instructions (CLAUDE.md, agents, skills) stay on. Your sign-in and your own deny
  rules and sandbox are carried over, and nothing else from your settings.
- New automatic checks for a project: Changes only files under …, Leaves these files unchanged (names or patterns such as
  `test/**`) and Changes at most N files.
- The command passes now also runs once on the start point, before the change. Side by side shows which tests the change made
  pass, which passed before and still pass, and which it broke (for TAP, node:test, pytest, Jest and Vitest output; other
  commands are compared by whether they passed). Results on a start point are kept for a week.
- The command passes can instead be met when the change breaks nothing that passed before: useful when some tests already
  fail on the start point. A test that is skipped or deleted now, or fewer passing tests, counts as broken even when the
  command passes.
- A question Worca answered with its own pick (the example says "Worca picks a sensible answer") now meets Finishes without
  needing help. A review loop that runs out of rounds fails Finishes without an error.
- Compare says in short what changed and shows a difference only when it is big enough to trust: cost at least 20 % and
  $0.01 a try, time at least 20 % and 10 s, sent back at least 0.5 a try, and at least 2 finished tries on each side.
  Otherwise it shows no difference. It also shows the questions Worca asked in each try.
- Smaller changes: a Library script check counts only when the script gives a verdict; saving a draft that is the same as a
  version does not make a new version; Try N more asks first; a note on what an example needs to say; "Save and stop the
  test?" and "Run it once" say what they do; in mock mode the page says so.
- Not covered yet: it is not a network block, so do not keep forge logins in `~/.netrc` (`_netrc` on Windows) while you
  test; a flaky test can show as broken; test names are read only from TAP, node:test, pytest, Jest and Vitest output.
  The full list is on the page.

Chips: Tests · Pretend · The command passes · experimental: turn it on in Settings › Labs

Read it: [Workflow tests › Tests on a project](../workflow-tests.md#tests-on-a-project)

Pull requests (add each number when it opens):

- Workflow tests: plugins off, file checks, before and after (#979)

## Your criteria, checked by Worca (Labs)

**Say in your own words what a good result needs, and Worca checks it on every try.**

An example can list your criteria, sentences a good result makes true, and an AI model you pick checks each one on every
try, with its reason and a quote from the result as proof; new exact checks (Every quote is in the files, Numbers come from
the files, No personal data, Links work) need no AI. You answer Agree or Disagree, and Check the checker breaks a good
result on purpose to see whether Worca notices, so How reliable is Worca's checking can show which criteria you can trust;
a criterion Worca judges unreliably is shown but never decides better or worse. The AI checks count in the spending limit
(those made for a test also in its own cost limit), and "Checked with" says who pays for them, as far as Worca can tell.

Chips: Your criteria · Check the checker · By criterion · experimental: turn it on in Settings › Labs

Read it: [Workflow tests › Your criteria](../workflow-tests.md#your-criteria) · [Costs](../costs.md#hard-limits)

Pull requests (add each number when it opens):

- Workflow tests: your criteria (#979)

## Choose who interviews, per feature

**Pick the harness, model and effort for a feature's Requirements.**

New feature has a **Who interviews** group: Harness, Model and Effort. Rounds, code looks, file reads and Feature chat run on the choice, on Claude, Codex, Copilot, Gemini CLI or another harness Worca can lock down. What a harness cannot do is skipped with a note, never sent to Claude: a code look on a harness that cannot read the repo, a PDF on one that takes text only. Each step names what ran it and its cost (billed, ≈ estimated or cost unknown), and the **so far** chip opens **Cost of this feature**. The model chip changes a running feature from the next step, with a confirm when the switch loses something. The code look shows as a step with **Show what it found**, and the Product brief has **Who makes it** and **⋯ › Refresh the brief**.

Chips: harness, model and effort · Cursor never offered · skipped with a note · cost billed or ≈ · code look as a step · brief per choice

Read it: [Requirements](../requirements.md#choosing-the-harness-and-model)

Pull requests (add each number when it opens):

- Requirements: choose the harness and model per feature and per Product brief (#1234)

## Set your roles once

**Pick your models in the setup assistant. Everything else follows.**

Your roles now beat Worca's own defaults. Role reviews use your role, not the built-in Sonnet 5.5. Every engine has roles now, Copilot CLI and the other beta engines included. The setup assistant shows roles for Claude and each engine it finds ready. The workspace scan runs on your Everyday tasks role. Create workspace saves no model of its own unless you change one, so its re-scans follow your roles. Old workspaces no longer ask for a model on every re-scan. The sub-agent picker says which Claude model each choice runs: sub-agents do not follow your roles yet.

Chips: roles first · every engine · setup assistant · workspace scan · no re-scan prompt · honest sub-agent labels

Read it: [Model roles](../models.md#model-roles)

Pull requests (add each number when it opens):

- #1153 Set your roles once

## Built-in workflow models live on the Models page

**The built-in workflows run on a Copilot-only install that is not signed in to Claude Code.**

The built-in workflows no longer pin first-party Claude models. Each model they used is now a factory default on the Models page: a new **Second-opinion reviewer** helper job for a role review's second opinion (Opus 5.5 · medium) and Memory defragment (Sonnet 5) show theirs as "(default)", and the Plan Review step row names its own in the hint (Sonnet 5.5 · medium, role reviews only). When Claude Code is signed out, a factory default that needs the sign-in is dropped: the step uses your role, the run's model or Claude's default, and the run log says so once per setting. When the second opinion has no other model, it runs at another effort. A model you set is never replaced: if it needs the sign-in while signed out, the start is refused, naming the setting and the model.

Chips: Models page · factory defaults · Second-opinion reviewer · signed out · one warning per setting · refused, never replaced

Read it: [Built-in workflows take their models from the Models page](../models.md#built-in-workflows-take-their-models-from-the-models-page)

Pull requests (add each number when it opens):

- Built-in workflow models live on the Models page

## The assistant works with your tool panel tabs

**Chat can open, look at and read the Browser tabs beside it.**

In a chat with a project, the assistant can open a tab for you (`open_tab`: a local preview, an allowlisted site, a Terminal, Files or Changes tab), marked as opened by the assistant. It can screenshot a Browser tab into its reply (`screenshot_tab`) and read the page's text and console errors (`read_tab`), from a fresh headless load on the Worca server. It reaches only this chat's tabs and its project's, and other sites follow the chat's web allowlist. **Pick element** in the Browser tab's toolbar puts a screenshot of the element you click, and its selector, into the chat composer.

## The tool panel opens on an Overview

**A run, chat or project shows what it holds before you pick a tab.**

The tool panel's first icon is the Overview: for a chat, its project and model, its context window (also from the composer's meter), the runs it started with their pull requests, the files it showed and saved, and the commands and Actions still running, each with Stop. A run shows its status, branch, checkout, pull request and artifacts; a project its recent runs. The **+** page still opens a new tool.

Pull requests (add each number when it opens):

- Tool panel Overview

## Chat file cards open in a tab

**With "Open chat links in the panel" on, a file the chat showed opens in a Files tab.**

A click on a file card's name opens its stored copy in a Files tab of the chat, and its small icon becomes **Quick look** (the pop-up). Images keep the pop-up and get **Open in panel**. A file that is already open comes forward instead of opening twice. With the setting off, every card opens the pop-up as before.

## Chat links open in the tool panel

**File paths and web links in the chat's answers open in tabs beside the chat.**

A file path the chat names (`src/app.js:120`, or a bare `app.js` when only one file has that name) becomes a link once worca confirms it exists in the chat's folder or followed run, and opens a Files tab at that line; an archived run's files open from its branch. Web links open in a Browser tab of the chat, unless the site refuses being framed: then they open a new browser tab inside the click, and a server-side check spots sites that refuse. The assistant can open files too (`open_tab` with a path and line, 3 per turn), and an open file or address is brought forward instead of opened twice. A `show_files` card gains **Open in panel**. Settings › Chat › Links in answers turns it off.

Chips: file links · web links · open_tab files · framing check · Open in panel · Settings › Chat

Read it: [Terminal › Links from the chat](../terminal.md#links-from-the-chat)

Pull requests (add each number when it opens):

- Chat links in the tool panel (issue 1064)

## Requirements (experimental)

**Define a feature with Worca before anything is built.**

A product owner describes a feature in a few sentences and Worca interviews them, a few questions at a time, into a testable spec: goal, actors, flow, edge cases, rules, acceptance criteria and assumptions. Six checks say when it is Ready, and **Start in Worca** starts a normal run with the spec as its task. A product brief, made once per project or workspace from its default branch, lets every interview there start from what the product already does; edits to the spec or the brief are kept. A feature can come with files (emails, tickets, a spec, screenshots): Worca reads each once, the interview uses what it took from them, and the files you switch on go to the run. **Feature chat** beside a feature answers from what Worca already knows about it, drafts answers to the open questions and proposes spec changes as cards; nothing changes until you submit or accept, and each message shows what it cost. A feature can be exported to the team's tracker (Jira first) as a ticket: a preview shows exactly what is sent, **Export again** updates the ticket or comments on it, and a run started from the feature reports back to the ticket. A feature can also start from a ticket: **From a ticket…** on New feature takes its title, description, acceptance criteria, comments and the attachments you pick, and the feature stays linked to it (the Jira plugin's 0.2.0 update, which also brings Ticket updates).

Chips: Requirements · interview · Ready · Start in Worca · product brief · Requirements interview model · files · Feature chat · export to Jira · start from a ticket · experimental: turn it on in Settings › Labs

Before a build starts with a workflow, **Start in Worca** opens **Set up this run**: pick a saved run preset and change each agent's model, effort and loop budget for this run only, at any interface level. The reason for starting before Ready is saved the moment you give it, and a started run opens its run page.

Read it: [Requirements](../requirements.md)

Pull requests (add each number when it opens):

- Requirements (#882)
- Requirements: files (#975)
- Requirements: Feature chat (#989)
- Requirements: export to a tracker (#1010)
- Requirements: start from a ticket (#1041)
- Requirements: set up a run before it starts (FEAT-9)

## Ticket updates (experimental)

**Say what a finished run does to its ticket, per project.**

In Marketplace › Installed › Jira, Azure Boards or GitHub Issues › Settings, a saved connection gets **Ticket updates**: the projects you work on and, per project, Don't move, Any Done status or one of that project's own statuses. A run that writes back moves its ticket by that rule, and Worca's comment ends with a line saying what happened. In Jira, Any Done status never closes a ticket as Won't Do or Duplicate, and Worca fills in a required Resolution. A move the tracker refuses becomes a "Not moved" line and the comment still posts; a refused token, a rate limit, a server error or a timeout fails the write-back so it can be retried. Azure Boards moves a work item to its type's Completed state (Resolved is not done yet) or to a state you pick; GitHub Issues closes an issue as completed or as not planned, or reopens it, and a repository is a project. New run and the Requirements export list only the projects you work on. Until you save, each plugin's old setting (**Transition on completion**, **Close work item on completion**, **Close issue on completion**) works as before. Jira needs the plugin’s 0.2.0 update, which also lets a Requirements feature start from a ticket.

Chips: Ticket updates · Jira · Azure Boards · GitHub Issues · projects you work on · Any Done status · experimental: turn it on in Settings › Labs

Read it: [Ticket updates](../ticket-updates.md)

Pull requests (add each number when it opens):

- Ticket updates (#1072)
- Ticket updates: Azure Boards and GitHub Issues (#1133)

## Independent reviewers for any workflow

**Any workflow can review a plan with several independent reviewers, each on its own model.**

A node's config can declare reviewer roles (for example Correctness and Security). The run starts one reviewer per role in parallel, each sees only its own role, and their findings go to the refiner in one file. Each role can run on its own model and effort, set in the workflow, the project's settings or for one run.

**Every finding gets an answer.** The refiner (or an implementer, now also allowed as a reviewer's sink) marks each finding fixed, or disputed with a reason; one it does not answer stays open. Each round records how many findings were raised, fixed, disputed and open, and the plan card shows those counts per role. When two roles ask for opposite changes to one section, the plan card asks you to decide, and your pick goes into the plan's Clarifications.

Why: independent reviewers and a model per reviewer are part of the engine (#990).

**No silent fallbacks.** A model the run's engine cannot run (a Claude model on a Codex run, for a node or a role) is now named in a warning on the run page, once, instead of being dropped quietly. The Chat run card lists one Agents row per reviewer (`Plan Review · Architect` …) with a model and an effort. A role review can name one role as its second opinion, which runs on a different model by default.

**Code role reviews.** A reviewer can review the diff as independent roles, for example `correctness`, `security` and `fit` (Project fit), on the same engine step with the new `diff` target. Their merged findings go to the implementer's fix, and a clean role is skipped in later fix cycles. Any workflow's reviewer opts in by node config, with its wires unchanged. The review loop's decision card lists the role rows.

**Review quality per role.** `GET /api/stats/review-quality` sums each role's raised, fixed, disputed and open findings over finished runs, for plan and code reviews apart. It reads only the counts each run records, never the findings' text. Runs finished before this change have no data.

Chips: role reviews · a model per role · node config · dropped-pick warning · per-reviewer rows · Devil's advocate · finding dispositions · conflict decisions · code role reviews · diff target · review quality API

Read it: [Per-role models](../models.md#per-role-models)

Pull requests (add each number when it opens):

- Independent reviewers, engine first (#990)
- Cleanup: drop dead role-review paths (#990)

## Run presets and Cost tags leave Labs

**Two Labs features are now simply part of Worca.**

Run presets and Cost tags are always on, with no switch in Settings › Labs. Keep awake leaves Labs too: it stays on by default, and its switch in the account menu is now an ordinary setting. If you had turned Keep awake off, it stays off.

Chips: Run presets · Cost tags · Keep awake · out of Labs

Read it: [Keep awake](../keep-awake.md)

Pull requests (add each number when it opens):

- Graduate Shaper, Run presets, Cost tags and Keep awake

## See when a newer Worca is out

**Settings › About says whether you run the latest stable Worca.**

The About card now marks the version **Latest** or **Update available: X.Y.Z**, and while an update
is out it links to that release's **What's new** page and to the GitHub **Changes since** view; a
**Release notes** link is always there. A small **Update available** marker in the sidebar foot
opens the card. Worca checks the npm registry's `latest` tag at most every 12 hours, and an open
tab asks again when it regains focus (a release candidate never counts as newer). Run from a git
checkout, the card says **Source build** and npm is never asked. Offline, nothing shows. Turn it
off with **Check for new Worca versions** in the same card; turning it back on checks afresh.
**Update to X.Y.Z** on the same card installs the latest stable and restarts Worca: running runs
pause and continue after the restart (when auto-resume is on), and the page reconnects by itself.
**Choose version…** picks a release candidate or rolls back; a version older than 1.14.0 installs
and then has to be started by hand with `worca ui`. This works when Worca was started with
`worca ui` from an `npm install -g` install whose global folder you can write to; otherwise the card
says why and shows the command to run. Shared and hosted installs keep the buttons off. A failed
install starts the previous version again and shows npm's reason on the card. Nothing updates
automatically.

Chips: About · version · release notes · update

Read it: [Getting started](../getting-started.md)

Pull requests (add each number when it opens):

- See when a newer Worca is out (#841)
- Update Worca from the About card (#841)

## Plugins work behind a proxy

Plugin task sources (GitHub, Azure Boards) and chat channels (Telegram, Slack, Discord, Teams) now follow `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` like worca itself, so they work on a network whose only way out is a proxy; loopback and `NO_PROXY` hosts go direct. They get `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `SSL_CERT_DIR` too, for a proxy that re-signs TLS. A proxy the plugin can't use is a warning in its log instead of a bare `fetch failed`. A proxy URL that carries a user name and password is never handed to plugin code. Plugins then go direct, and worca says why: the UI server when it starts, the CLI at its first plugin call. A plugin that drives its own command-line tool goes through the proxy only if that tool reads the variables.

Upgrading: plugin calls that went direct now go to the proxy. Add a tracker on your own network to `NO_PROXY`. Under an outbound network policy in `allow` mode, or the Docker egress overlay, allow the plugins' hosts, or their calls are refused.

## Re-scans run on the model you chose

**Workspaces stop silently defaulting to a scan model.**

A workspace keeps the scan model it was created with, and every re-scan (the automatic one
after **Add projects** / **Remove**, and the header's Re-scan) runs on that saved pick. A
workspace with no saved model (an older workspace, or one whose saved model left the catalog)
does not fall back to a default: the re-scan opens the choose-a-model window (the same menu as
the create wizard, pre-filled from Settings › Runs › Workspaces). Save it and the scan runs on
it and keeps it for later; close the window and the re-scan is skipped. The workspace header's
**Scan model** control shows the saved pick and changes or clears it any time.

Chips: Workspaces · scan model · re-scan

Read it: [Workspace map](../workspace-map.md)

Pull requests (add each number when it opens):

- Re-scans run on the model you chose

## Pin any workflow to the Chat home

Any workflow can be a quick button on the Chat home: pin it from the Library row's ⋯ menu or the workflow page's **Workflows** menu. One pin sits in the row after the built-in tiles and the rest are listed in **More** under **Pinned**. A pinned tile arms New run with that workflow. Read it: [Chat home](../chat-home.md)

## Run presets (beta)

Save a New run setup as a named preset, pick it later, type a prompt and start: the run gets the preset's choices for that run only, and the project's settings never change. Read it: [Run presets](../run-presets.md)

- Every new run keeps its setup, and a finished run's page has **Save as preset** to turn it into a preset.
- The Chat home shows your presets as one-click chips under **Start from a preset**.
- Schedules follow their preset, `worca run --preset NAME --prompt "…"` starts one from the terminal, and Ask Worca proposes runs from your presets. Run presets are now in beta and on by default.

## Files in the chat

**Ask Worca shows the files it makes, right in its reply.**

When Ask takes a screenshot, makes a chart or finds a report or a run artifact, it now puts the file into its answer as a files card: images inline, every other file as a row with its kind and size. A click opens the viewer with zoom, next/prev, full screen and Download, and each file has Download and Show in folder buttons, which open the folder the file came from. Files are copied into the chat, so the card still works after the original changes, and it comes back when you reopen the chat. Credential files and anything outside the chat's folders are refused; SVG is shown only as an image and HTML only as source.

Read it: [Files in the chat](../show-files.md)

Pull requests (add each number when it opens):

- Files in the chat: show_files and the files card

## Watch PR fix runs in the chat

**The chat that opened a pull request sees its fix runs.**

A pull-request card in Ask Worca now shows the PR's Watch PR status, live. When Watch PR (or Resolve) starts a fix run
on that PR, the chat gets a live run card for it by itself, showing what started it (conflicts, failing checks, review
comments) and, at the end, whether the fix was pushed, even when the chat was closed.

Chips: Ask Worca · Watch PR · fix runs

Read it: [UI levels › History](../ui-levels.md#history)

Pull requests (add each number when it opens):

- Watch PR fix runs in the chat

## Runs redesign

**One run model, one look, everywhere.**

Runs and Run-after chains are now one thing on every surface: the Runs list, the chat card and the
run and group pages draw the same dot, the same status line and the same actions. A **?** marks a run that is waiting
on your answer (a question, a plan to approve, a gate or a recovery), a plain amber dot one that needs you because of
its pull request (the chip says why), and a **!** one that failed. The list filters and groups from one View menu, rows can be selected and stopped,
archived or deleted together, and any run can join a group. A server restart now pauses live runs and resumes them.
Your existing runs, chains, archived runs and schedules carry over, and old links still open.

Chips: one status line · ? asks you · View menu · select and act · groups · restart pauses

| | Before | After |
| --- | --- | --- |
| Runs list, light, desktop | ![](shots/unreleased/runs-redesign/runs-before-light-1440.jpg) | ![](shots/unreleased/runs-redesign/runs-after-light-1440.jpg) |
| Runs list, light, phone | ![](shots/unreleased/runs-redesign/runs-before-light-375.jpg) | ![](shots/unreleased/runs-redesign/runs-after-light-375.jpg) |
| Runs list, dark, desktop | ![](shots/unreleased/runs-redesign/runs-before-dark-1440.jpg) | ![](shots/unreleased/runs-redesign/runs-after-dark-1440.jpg) |
| Runs list, dark, phone | ![](shots/unreleased/runs-redesign/runs-before-dark-375.jpg) | ![](shots/unreleased/runs-redesign/runs-after-dark-375.jpg) |
| Run page, light, desktop | ![](shots/unreleased/runs-redesign/run-before-light-1440.jpg) | ![](shots/unreleased/runs-redesign/run-after-light-1440.jpg) |
| Run page, light, phone | ![](shots/unreleased/runs-redesign/run-before-light-375.jpg) | ![](shots/unreleased/runs-redesign/run-after-light-375.jpg) |
| Run page, dark, desktop | ![](shots/unreleased/runs-redesign/run-before-dark-1440.jpg) | ![](shots/unreleased/runs-redesign/run-after-dark-1440.jpg) |
| Run page, dark, phone | ![](shots/unreleased/runs-redesign/run-before-dark-375.jpg) | ![](shots/unreleased/runs-redesign/run-after-dark-375.jpg) |
| Group page, light, desktop | ![](shots/unreleased/runs-redesign/group-before-light-1440.jpg) | ![](shots/unreleased/runs-redesign/group-after-light-1440.jpg) |
| Group page, light, phone | ![](shots/unreleased/runs-redesign/group-before-light-375.jpg) | ![](shots/unreleased/runs-redesign/group-after-light-375.jpg) |
| Group page, dark, desktop | ![](shots/unreleased/runs-redesign/group-before-dark-1440.jpg) | ![](shots/unreleased/runs-redesign/group-after-dark-1440.jpg) |
| Group page, dark, phone | ![](shots/unreleased/runs-redesign/group-before-dark-375.jpg) | ![](shots/unreleased/runs-redesign/group-after-dark-375.jpg) |
| Chat card, light, desktop | ![](shots/unreleased/runs-redesign/card-before-light-1440.jpg) | ![](shots/unreleased/runs-redesign/card-after-light-1440.jpg) |
| Chat card, light, phone | ![](shots/unreleased/runs-redesign/card-before-light-375.jpg) | ![](shots/unreleased/runs-redesign/card-after-light-375.jpg) |
| Chat card, dark, desktop | ![](shots/unreleased/runs-redesign/card-before-dark-1440.jpg) | ![](shots/unreleased/runs-redesign/card-after-dark-1440.jpg) |
| Chat card, dark, phone | ![](shots/unreleased/runs-redesign/card-before-dark-375.jpg) | ![](shots/unreleased/runs-redesign/card-after-dark-375.jpg) |

Pull requests (add each number when it opens):

- Runs redesign: corners and one button
- Runs redesign: one run model
- Runs redesign: the Runs list
- Runs redesign: cards and pages
- Runs redesign: upgrade safety, states, alerts, What's new

## Plugin updates work on Windows

`worca plugin update` no longer fails on Windows with `Path is a directory: true`. The installed version's link is replaced cleanly, and the previous version's files stay untouched until cleanup.

Pull requests (add each number when it opens):

- Plugins: update works on Windows when the current version is a junction (#987)

## Worca in a container behind a corporate proxy

`worca container` started from a Worca terminal no longer gives the box Worca's own local proxy (`127.0.0.1`), which inside the container pointed at the container and failed every request. The box gets the corporate proxy from Settings › Network proxy when that proxy needs no login. Otherwise it gets no proxy, and one line says how to set the proxy up in the box. For a proxy that re-signs TLS, `WORCA_CA_CERT` in the container `.env` mounts the corporate CA. Worca, Claude Code, git, curl, `gh` and Python in the box then trust it.

Read it: [Corporate proxy and CA](../docker.md#corporate-proxy-and-ca)

Pull requests (add each number when it opens):

- Container: a reachable proxy and the corporate CA (#1015)

## Plugin answers survive a crash on exit

On Windows with Node 24, a plugin call that made one web request (such as Jira's issue list or a single issue) failed with `child exited 3221226505`, although the plugin had answered. Node crashed while the plugin's process was exiting. Worca now keeps an answer that arrived in full and logs a warning, and the plugin's process ends in a way that avoids the crash.

Pull requests (add each number when it opens):

- Plugins: keep a plugin's answer when its process crashes on exit (#1051)

## Attach Requirements features in Chat and New run

**Bring a feature you specified into a message or a run, without opening Requirements.**

**Pull from Requirements** in Chat and New run now attaches features instead of starting a run. Pick them from a list with checkboxes, or type `#` in the box and search by title or `FEAT-7`. Each shows as a card with its title, ID and criteria count, up to 10. Nothing is sent or started until you click Send or Run, and the task text is optional. Only the feature's spec text goes in, from its latest started version, as context: no files, and no run linked to the feature. Features are limited to the project or workspace you picked, a feature never started cannot be attached, and an archived or deleted one blocks Send and Run until you remove it. Changing the project asks before it removes anything. If an attached feature was not Ready when it last started, the run pauses before any work and asks you to agree, in every workflow and in Away mode too. A sent message shows each feature as a card that opens the text it carried. If a feature already has a run going, New run asks you to confirm.

Chips: attach with # or a picker · up to 10 · context only · latest started version · agree before work if not Ready · project scope asks first

Read it: [Requirements](../requirements.md#pull-from-requirements)

Pull requests (add each number when it opens):

- Requirements: attach features in Chat and New run

## A new Chat home and one Activity panel

**The Chat home now has four feature tabs, Build, Review, Design and Automate, with a card for each thing you can start, and the top bar has one Activity panel.**

A card sets up the composer and nothing more: New run, Build workflow and Schedule arm their chip, Fix an issue, Research and the review cards leave a starter prompt, and a Design card adds a removable format chip so your send starts a design. **More actions** holds Add project, Readiness check, Tidy memory and your pinned workflows. The old quick-action row, the run and chat tabs and the promos are gone from the home, and the home sits a little above the middle of the page.

**Activity** shows Needs you first, then Recent, then **See all activity**, with one badge: the amber Needs you count, else a neutral count of what is new since you last opened it. The Scheduled tab moved out; Schedules stay in the sidebar.

## One list of a run's files

The run page's Agents tab no longer has an **Artifacts (N)** button under each agent card. The Artifacts tab lists the run's files.

## Watch PR merges the base from the pull request's repository

**Watch PR now takes the base it merges from the remote of the pull request's own repository, not from your Sync remote.**

In a fork, where Sync remote is `origin` and the pull request is on `upstream`, a conflict or behind fix run used to merge
your fork's old copy of the base. It now fetches and merges `upstream`'s. With no remote for the pull request's
repository, the Sync remote is used as before. If the fetched base lacks the commit the pull request reports, no fix run
starts: the watch stops and names the missing ref. Once you have fetched it, use **Resolve** for a merge conflict, or
turn **Watch PR** off and on for a PR that is only behind. Pushing is unchanged.

Chips: Watch PR · Git

Pull requests (add each number when it opens):

- Watch PR merges the base from the pull request's repository
