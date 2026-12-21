# Memory

Memory is what Worca remembers across runs and chats: short markdown notes
with rules and preferences that agents read before they work. There are three
kinds. **Global** memory holds the rules every project shares. **Project**
memory holds one project's own notes. **Team** memory shares a project's notes
with your teammates. A run on this machine writes its notes into memory
itself. A run in a sandbox proposes them, and you decide which ones stay.

## Where to find it

- **Global memory:** **Settings › Memory**. It shows from the **Advanced**
  level (see [ui-levels.md](ui-levels.md)).
- **Project memory:** open a project from the sidebar's **Projects** page and
  click its **Memory** tab.
- **Team memory:** the **Team** view inside a project's **Memory** tab.

## The three scopes

**Global** notes load into every run and chat. **Project** notes load only
for that project. **Team** memory is a project setting, off by default. It
needs a git project with an `origin` remote, and it keeps the shared notes on
a `worca-memory` branch of that repository. A secret check runs before
anything is shared.

In the project's **Memory** tab, **Notes | Team** switches between the two
views. The **Team** view has a **Local · Team · Both** choice for which memory
runs and chats load:

- **Local**: this machine's notes only (team memory is off).
- **Team**: the team's notes only.
- **Both**: the team's notes and yours. Your note wins over the team's note
  of the same name.

Each note carries a state: **Local only**, **Shared**, **Team only**,
**Pending push**, **Held**, **Blocked** or **Removing from the team**. Click
**Sync now** to fetch and push straight away. The notes that existed before
you turned team memory on stay on this machine until you pick which to share
with **Share existing notes…** (or **Review notes…** in the one-time offer).
Click **Compare…** to settle a note the team holds differently from you, and
**Undo last seeding** to put your local notes back as they were before the
seeding. It also releases the notes the seeding held back. Notes it already
shared stay on the team; use **Remove from team** on a note to take it off.

When Worca finds that a project's `origin` already has team memory, the
project's **Overview** says "Your team shares memory for this repository".
Click **Turn on** to use it, or **Not now** to leave it.

## Notes

The **Notes** view lists the files in a scope. Click a file to open it, or
click **New file** to add one. A file is markdown with a short header: its
name, a one-line description of when it matters, and optional `paths` so it
loads only when a matching file is read. Worca stamps the source and the date.
Click **Save** to keep your edit, or **Delete** to remove the file.

The **History** card lists snapshots of the scope. Each one holds every file
the scope had just before a change. Click **Restore** on a snapshot to put the
whole scope back as it was then: files added since are removed, and the others
get the text they had then. Worca takes a snapshot of the current files first,
so you can restore that one to go forward again.
History shows from the **Expert** level. The health card, with its
**Defragment** button, also shows from Expert, except that an overdue or failing store always shows it.

## What runs write

While a run works, its agents can add a note, change one or empty one. After
each step of a run on this machine, those notes go straight into memory,
stamped with the run they came from. No one has to approve them. The run's log
says what changed, in a line such as `Memory: +1 ~0 -0 by implementer: added
testing.md`, and its page lists them in its **Memory** tab (Advanced), one row per
note per step, from the moment the first one is stored; a row opens its note
here (the row of a removed note or of a failed write opens nothing). The
run's later steps still load the notes the run started with. The next run
loads the new ones.

An agent can also change the notes a step loads, for example under an engine
other than Claude Code. After each step, Worca puts them back as the run started
with them, and the log counts each change as a failed write. When steps run side
by side, the change is reported under the step that finished first, and a step
that started before it was put back may have loaded it.

When team memory is on, a project note a run adds or changes is shared with
the team, and a shared note a run empties is removed from the team. No click is
needed. The secret check still runs first and stops a push that holds a secret.

A project whose team memory is set to **Team: team notes only** does not load
its other local notes into runs. A run that writes a note with the name of one
of them replaces it, and the run's log says so in one line. With team memory on,
that note is then shared with the team. The note it replaced is kept in a
**History** snapshot.

**History** keeps the last 20 snapshots of each scope. Each step of a run that
changes a note takes one first, so a note the run replaced or removed is in that
snapshot. **Restore** does not bring back one note: it puts the whole scope
back, so the notes written since that snapshot are removed too.

To get one note back and keep the rest, open its file in the snapshot's folder
on the machine that runs Worca, paste the text into the note and click **Save**.
The folder is `memory/.history/global/<snapshot>/` for Global and
`memory/.history/projects/<projectKey>/<snapshot>/` for a project, under
`~/.worca-cc` by default ([storage.md](storage.md)). Hover a row in **History**
to see the snapshot's name.

A scope that is full (50 files by default) refuses a run's new notes until you
defragment it. Changes and removals of existing notes still go in. The health
card then shows **Defragment overdue** and says the scope is full.

A repeating schedule can run the defragment for you, with no one there. Make one
schedule per scope, for example:

```bash
worca --memory-scope global --workflow wf_memory_defrag --every "day 03:30"
```

See [scheduled-runs.md](scheduled-runs.md) for the schedule forms.

To keep a run from loading or writing any notes, turn on **Run without memory**
in the new-run form's **Advanced** section (Advanced level and up). No notes
load and none are written. It helps when you want to compare a run with and
without memory.

### Notes waiting for approval

A run in a sandbox (Docker or E2B) does not write memory itself. Its notes wait
in a **Waiting for approval** list, at the top of the scope's **Memory** view
below Expert, with the run they came from. Notes that runs of older Worca
versions proposed wait there too. Each proposal says whether it would **Add** a
note, **Update** one or **Remove** one. An update lets you open **The note now**
to see what it replaces.

- Click **Approve** to write the note. When team memory is on, it is shared
  too.
- Click **Reject** to drop it.

## Defragment

Notes pile up. The health card at the top of a scope shows a badge (**No
memory yet**, **Healthy**, **Defragment due**, **Defragment overdue** or
**Writes failing**) with the file count and the writes since the last
defragment. Click **Defragment** to merge duplicate topics, split overgrown
files, drop stale rules and tighten the one-line descriptions.

A defragment looks at the size of always-on memory over every scope an agent
loads: Global, the project's notes and its team notes together. A note counts
as always-on when it has neither `paths` nor `roles`. The run's brief gives the
total and each scope's share; over the limit it says so as context, not as a
reason to finish, because a defragment edits only one scope. The **Memory
defragment due at always-on size** setting is that limit for the total in the
brief. The **Defragment due** badge and the "bytes always loaded" line still
judge each scope on its own. The total is approximate: it counts every local
note of the project (also held ones, and local notes that "team notes only"
mode does not load), and a Global defragment measures it for the project that
launched it. The defragmenter prefers adding `roles` (for a note that matters
to some agents) or `paths` (for a note about particular files) over keeping a
note always-on, then splits the part that is specific, then condenses what is
left. When team memory is on, a defragment shares the project notes it changed
and removes the ones it merged away or emptied from the team. The team copy
keeps `paths` but not `roles`, so a note that matters to only some files gets
`paths` to be scoped for teammates too.

A defragment is an ordinary run, so it shows in your runs list. The previous
files stay in **History**. While one is live, the button reads **Open run** and
takes you to it. A global defragment needs a registered project to run in: the
card says "Runs on" that project, and you pick another on the New run page. You
can also start it from the New run page with the **Memory defragment** workflow
and its **Memory scope** control: **Global** or **Project**. That control shows at
Expert; below Expert the run uses Global.

The **▾** beside **Defragment** offers **Schedule…**. It opens the New schedule dialog
set to Memory defragment and this scope (and, for global memory, the project it runs
on), weekly on Monday at 09:00 to start with; change the time before you press
**Schedule**. It is offered while a defragment runs too: the schedule starts its
runs later.

The model every defragment run uses is a helper job: change it under **Models ›
Jobs › Helper jobs** for an engine that has that job, or under **Roles** for the others (see [models.md](models.md)).

## Related

- [ui-levels.md](ui-levels.md): which controls show at which level.
- [models.md](models.md): the model a defragment run uses.
- [runs.md](runs.md): what a run is, and how to open it.
- [storage.md](storage.md): where Worca keeps memory on disk.
