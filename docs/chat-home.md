# Chat home

The Chat home is the page Chat opens on: the heading ("What should worca do?", the verb slowly turning), the composer,
and below it one block of tabs and cards. The heading sits a little above the middle of the page (its top at about a
fifth of the page's height), and the heading, the composer and the tabs stay where they are when you switch tabs. A
card only arms the composer. Nothing is sent until you send.

The composer is a compact bar of icons, with the engine's mark on the model button (Advanced); the [Chat](chat.md#which-engine-answers)
page lists them. For the small things in the composer and the chats list, see [Chat basics](chat-basics.md). Chat apps (Telegram, Slack, Discord, Teams) can start a chat and a run too: see [Plugins](plugins.md).

## The feature tabs

Four tabs sit under the composer: **Build**, **Review**, **Design** and **Automate**. Build opens first; Worca remembers
the last tab you picked. The arrow keys, Home and End move between the tabs. With the design flag off there is no Design
tab. Each tab shows its cards (a name and a one-line hint):

| Tab | Cards |
|---|---|
| Build | **New run**, **Build workflow**, **Fix an issue**, **Research** |
| Review | **Review a PR**, **Security review**, **Review a document**, **Explain a diff** |
| Design | **Page**, **Presentation**, **Pitch deck**, **Video**, **Document** |
| Automate | **Schedule**, **Chain runs**, **Watch PRs**, **Track a run**, **Away mode** |

- **New run, Build workflow, Schedule** arm their chip in the composer.
- **Track a run** and **Explain a diff** arm their chip and open a run picker (Live runs, Finished runs); the run you pick
  is mentioned in the composer.
- **Away mode** arms the chip with "I'm away now".
- **Fix an issue, Research, Review a PR, Security review, Review a document, Chain runs, Watch PRs** put a starter
  prompt in the composer and focus it, so you can finish the sentence. A draft you already typed is kept.
- **A Design card** adds a removable format chip to the composer (the ✕ or Backspace in an empty field removes it), turns
  the heading's verb into "design" and changes the placeholder to a question for that format. When you send, Worca starts
  a design and opens it (`#design/<id>`); no chat message is posted. While the chip is armed, the design's gear (Lead
  and Builders models, Build fast, Pictures) sits in the composer's bottom row beside the model button, its panel
  opening upward, and its picks go to the new design; a plain chat never shows it. Files you attached go into the new
  design with the message, and leave the composer once it starts. A format chip and an intent chip never show together.
- **Your designs** sits in the middle of the Design tab's foot, under the cards. It opens your designs under them, on
  the same page: the newest ten as tiles, five to a row, and **More designs** under the tiles adds ten more until every
  design shows. A second click closes them. Open or closed is remembered in this browser; the first time, they are
  closed. With more than ten designs, **Search designs** sits at the right end of the foot while the list is open, and
  a search shows every match. With none, the list reads "No designs yet. Pick a format above to start one." `#design`
  and `#chat/new/design/all` open the home on the Design tab with the list open, and `#chat/new/design` with it closed;
  the address then reads `#chat`. See [Design](design.md#how-it-works).
- **Levels.** Schedule, Chain runs, Watch PRs and Explain a diff are Advanced; Explain a diff also needs git.

**More actions** is the ⋯ button at the right end of the tab row (hidden on Design, which shows **Your designs** under the cards)
and opens a menu: **Write a script** (left out on Build while the **Write a script** card shows), **Add project** ([Projects](projects.md)),
**Readiness check** (the readiness card of the chat's project, else of your most recent project, else Projects),
**Tidy memory** (arms New run with "Run Memory defragment on <project>"), then the Advanced and Expert items (Team metrics,
Add a model, New workspace, Remember something, Find tasks), then your **Pinned** workflows.

Under the block, **Start from a preset** shows your run presets when you have any.

Each card takes a fifth of the row. A tab with fewer than five cards (Build and Review, or any tab whose cards the
level or git hides) shows them in the middle of the row; five fill it. On a narrow page (the block under 600px wide)
the tabs scroll sideways and the cards sit two to a row, from the left. The side column beside a page shows no home.

## Pinned workflows

Pins no longer show in a row. Every pinned workflow is listed in **More actions** under a **Pinned** header.

- **Pin any workflow.** In the Workflows Library, open a workflow row's ⋯ menu and pick
  **Pin to Chat home**. On the workflow page, the top bar's **Workflows** menu has the same item (it is
  disabled until the canvas is saved). Pick it again to **Unpin from Chat home**.
- **Listed in More actions.** Pins show under a **Pinned** header, in the order you pinned them.
- **What a click does.** A pinned item arms **New run** with that workflow:
  the composer chip shows the workflow's name, and your message asks Chat to propose a run of that
  workflow. Nothing is sent until you send.
- **Unpin** from the Library's ⋯ menu or the Workflows menu, as above.
- **Nothing is pinned by default.** Someone who never pinned anything has no Pinned section.
- **Per person.** Pins are kept for each signed-in person (one list on a local install), in
  `settings.json` under `chatHomePins`, through `GET` / `PUT /api/chat-home/pins`.
- **Deleted or hidden workflows.** A pinned workflow that the workflow list no longer holds (deleted,
  archived, or hidden by its flag) simply doesn't show. Its pin is kept, so it shows again if the
  workflow comes back.

## Chats in the sidebar

Your chats live in the left sidebar, on every page, under the main menu. Top to bottom the sidebar is: the logo row
(fixed); a thin **quick strip** of four icons (Chat, Runs, Schedules, Workflows, with their badges) that shows only once
the main menu has scrolled out of view; one scrolling band with **Projects** and **Workspaces**, the main menu (Chat,
Runs, Schedules, Workflows), then the **Chats** section; and the Profile corner (fixed). The bottom of the band fades
while more sits below it.

- **The head.** "Chats", a search toggle, View ⌄ and **+ New**. It sticks to the top of the band, so New and search
  stay one click away after the menu scrolls off. Search opens a box under the head that filters the list by the
  server's search (`GET /api/ask/threads?q=`) and keeps the grouping; Escape in the box clears and closes it. The
  search text is never stored.
- **Grouped by project.** By default the chats sit under one foldable header per project (a folder icon, a
  workspace's icon for a workspace, the name, the count of the loaded chats and a chevron), newest first inside, then
  "No project" and "Several projects". View ⌄ › Group by still offers Date, Topic and None; the view is kept per
  browser (`worca-cc.chats.view.v2`; an older stored view is read once with Group by set to Project). Under project
  grouping a row's second line drops the project name. A chat row shows no cost or time.
- **Rows.** The Runs list's anatomy: a state column, a title that ellipsizes, a row ⋯ menu, a selection bar
  (⌘/Ctrl-click, Shift-click and a touch long-press select, as in the Runs list), the runs a chat started under it, and
  the shared list keys. The chat whose new reply lights the Chat row's dot carries a small dot of its own. "Show more"
  at the end pages in older chats. Pin and archive: Archive is blocked while a chat replies, runs a command or follows
  a run that is still going (the server answers 409 `CHAT_BUSY`), and sending a message in an archived chat
  unarchives it.
- **Always live.** The list re-reads on any page when a chat changes (debounced). Picking a chat on the Chat page opens
  it in place; on any other page it goes to Chat. On a phone the drawer is the full sidebar: the list's own controls
  (a group head, Show more, search, a selection) keep it open, and picking a chat or + New closes it.
- **Keys on the Chat page.** ⌘\\ folds the menu to its icon rail, ⇧⌘L shows the chats (it unfolds a folded rail or
  opens the phone drawer) and focuses one, ⌥↑/⌥↓ open the chat above or below. The icon rail shows no chats and no
  quick strip.
- **The menu's width.** Drag the menu's right edge (or focus it and use ←/→) to set its width, 180-400px; it is
  remembered in this browser. Dragging it narrower than 140px folds it to the icon rail, and dragging the rail wider
  unfolds it. Double-click the edge or press Home to reset it to 224px. Tablets, phones and an Ask column that folds
  the menu keep the rail, with no edge to drag.
- **No chats column on the Chat page.** The Chat page has no list of its own; New chat is one + in the conversation
  head (the browser extension's sidebar head shows the same +), and the top-bar search keeps a Chats group.
- **Designs.** While View › Show is Designs (a filter that shows only while the design flag is on), the list holds only
  chats with a design (`GET /api/ask/threads?show=designs`, its total and counts too), and its New is "New design": it
  opens the Chat home with a new chat and the Design tab in front (`#chat/new/design`); see
  [Design](design.md#in-the-chat).

**Where the other pages went.** Statistics and Team metrics (Insights), Requirements (Build, a Labs page),
Marketplace, Connectors and Models (Add-ons) and Team policy (Manage) are rows of the Profile corner's menu, under
small labels, each at the interface mode it had in the sidebar. Their addresses (`#stats`, `#models`,
`#marketplace`, …) still open them.

Topic groups: Select › Group N or a chat's ⋯ › Add to group… puts chats in a group (one group per chat; adding a
grouped chat moves it; ⋯ on a selected chat adds the whole selection). A group row shows its count and expands with ⌄; View › Group by › Topic lists one section per
group, then Ungrouped. Archive group is blocked while a chat in it is busy. With Smart run naming on, the group dialog
suggests a name from the chat titles and first messages on the Run naming model; off, it is a plain name field and
`POST /api/ask/groups/suggest-name` answers 404.

A design starts from any chat, and its chat is in Chat's list, counts and search like any other, with the **Design** mark
before its title ([Design](design.md#in-the-chat)). Workflows chats stay out of Chat's list and out of the browser extension.

## Ask worca beside the page

Every page with the top bar, except Chat, has an **Ask worca** button left of Activity ([Search and Activity](search.md)). It opens the
same Chat beside the page: the same chats, the same history and the same composer. On a wide window
the page moves over to make room; on a narrower one the chat covers the page until you hide it. A run
or a link you open from the chat there moves the chat aside, so the page shows; the button brings it
back. Workflows has its own chat and no button.

- **What the page gives the chat.** The composer shows the page as chips: a run (and the file open
  in its Diff), a project, a workspace, or the page itself. The **×** on a chip leaves it out of the
  messages you send from this page. It comes back the next time you open the page.
- **Where a message was sent.** A message sent beside a page shows "on Run · Diff" (or the page's
  name) under it, here and in Chat.
- **New chats.** A new chat beside a project, workspace or run page starts in that project or
  workspace. It follows the page until you pick a scope or send. A new chat on the Chat page starts
  in No project.
- **Size and layout.** Drag the column's left edge (or use the arrow keys on it) for 360–560px. Above
  1080px the column pushes the page, and the menu folds to its rail when the page would get too
  narrow. Between 761 and 1080px it covers the page. On a phone it fills the screen under the top bar.
- **Head buttons.** The chat's title opens your chats in a dropdown list; **Open History in Chat** at its foot goes to
  Chat and focuses the sidebar's chats. **New chat** starts one, **Open in Chat**
  takes this chat to the Chat page, and **Hide chat** closes the column. Open or hidden is
  remembered across pages and reloads. A dot on the **Ask worca** button means a new reply: the
  button opens that chat, as the Chat row does.

## Scope from a pasted link

A chat in **No project** can switch itself when your message holds links to an issue, a pull request
or a work item: GitHub `/issues/N` and `/pull/N`, Azure DevOps pull requests and work items, Bitbucket
pull requests and issues (https links only). Before the reply starts, worca compares each link with
the `origin` remote in every registered project's local git config. It reads no network and runs no
git command, and the remote's address never reaches the chat.

- **One project matches:** the chat switches to it. You see "Switched to <name>", the project button
  follows, and the message runs in that project. Links that match no project are ignored.
- **Two or three projects match** (one repository cloned twice, or links into different projects):
  nothing switches. The model is told which projects matched and may ask you with a scope card.
- **Switching back sticks:** after you switch such a chat back to No project, worca never switches
  it to that project again, as after "Continue without project" on a scope card.
- A project or workspace you picked is never changed, and Workflows chats never switch.
