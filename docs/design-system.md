# Worca design system

The one reference for how Worca looks. Every screen follows it; `test/ui-design-language.test.mjs` and
`tools/button-audit.mjs` enforce the rules marked (checked). When the guide and the code disagree, fix one of them in
the same commit.

## The rule (checked)

Feature CSS may place a library component; it may not change how it looks. A feature stylesheet may set where a
button, field, chip or card sits and how it flows (margin, flex, grid, width in a layout, `min-width`, position, display
for layout). It may not set its height, padding, corner, colour, border, font or shadow. When a component needs a look it
lacks, add the variant, size, shape or tone to the library (the `worca-ui` skill lists the steps), not to the feature.

`test/ui-library-look.test.mjs` reads every stylesheet in `ui/public/parts.json` and every place that builds markup, and
fails the build on a new violation. `tools/kit/registry.mjs` is the one description of the library the check reads.

**Detection rules** (what the check reads; the code is `tools/kit/look-rules.mjs`):
1. Library files are `design-system/*.css` and `shell/self-hosted.css` (tokens and element reset). Every other part is feature CSS.
2. The **subject** is the last compound of a selector. `:is()` and `:where()` are expanded, `:not()` and `:has()` are
   ignored, and a state or pseudo-element counts as its element. A class attribute selector names classes too:
   `[class~="btn"]` is `.btn`, and a part match (`[class*="btn-pri"]`, `^=`, `$=`, `|=`) names every library class it can
   match. `@media` is not part of an entry's identity, but the value is: the same property with another value under
   `@media` is its own entry. In a
   selector list each selector is its own entry, with spaces normalised. A subject with only shared state words (rule 5),
   or a bare `svg`, `span` or `*`, stands for the compound to its left when that one is a library control, field or
   chip: `.seg .on{background}` and `.x .btn svg{color}` are overrides.
3. **Outside override:** the subject holds a library class, or is a bare native control (`button`, `select`, `textarea`, `input`).
4. **Local look**, for a subject with no library class, when one of its classes is:
   - `beside`: in one class string with a library control, field or chip class;
   - `control`: on a `<button>`, `<select>`, `<textarea>`, `<input>`, `<summary>`, or `role="button|tab|option|switch|menuitem"`;
   - `named`: the last word of the class is `btn`, `button`, `badge`, `pill` or `chip`.
5. Shared state and utility words never make a class local: `is-*`, `has-*`, `on`, `active`, `open`, `sel`, `hidden`, `mono`, `muted`.
6. **Token override:** feature CSS may not redefine `--r-*` or `--h-*`. Without this, `.run-head{--h-md:36px}` would
   resize every button there.
7. **A link drawn as a button:** a class on an `<a>` or a `<label>` (`link`) whose rule gives a control's shape: a fixed
   height from 24 to 44px (or such a min-height with no vertical padding), padding at the sides, a fill or a whole edge,
   and a corner. A row or an option card, whose height comes from its vertical padding, is not a button.
8. **Inline paint:** a fixed colour, fill, edge, font, shadow or outline in an inline style: `style="…"`, `style: '…'`,
   `el.style.color = '…'`, `style.setProperty('color', '…')`, `style.cssText`. An inline style may size and place an
   element (a computed height, an icon's px) and may carry a colour that comes from data (a chart series, a user's pick).
9. **Focus rings are looks.** A feature's own `:focus-visible` outline is a look like any other: the library component's
   ring is the one to use. The rings that features drew before the check sit on the list as debt.

The look properties are height, min-height, padding, corner, colour, background, border, font, shadow and the like;
`height`, `min-height` and `padding` count only on controls, fields and chips, not on surfaces (card, dialog, table,
row), which keep the card-padding check. Placement properties never count.

**Reading markup.** A *class string* is read only in a class context, never from any string (`open`, `tab`, `card` and
`switch` are also words): `class="…"` in HTML or a template string; `className`, `class:` or `cls:`;
`classList.add/toggle`; `setAttribute('class', …)`; a string argument after a tag name. A class name held in a string
constant of the same file (`const GO = 'btn go'`) is read where a class context names the constant. Every literal of a ternary or
template counts, and only names that some stylesheet rule uses. For `control`, the JS shapes are: a tag literal as the
first or second argument of **any** call, with the class in a later string or options object; `createElement('button')`
with `.className =` on the same variable within 8 lines, or inside `Object.assign`; and a local `btn(…)` / `button(…)`
wrapper, in any argument order. Nested CSS (a style rule inside a style rule) is not supported: the check throws on it
instead of skipping it.

**Known misses** (the check does not see these, so a review must): a link that looks like a button by other means than
rule 7 (no corner, or a height from its padding), styling by id alone, class names built at run time from parts or held in
another file, a colour computed in script, CSS inside JS (shadow DOM), and a look inherited from a parent.

**How to run the checks.** A violation message names the file, the selector and the property, and says which library
class to use instead. Run `node --test test/ui-library-look.test.mjs` for the check, `node --test
test/ui-design-language.test.mjs` for the guide's tables and `node --test test/button-audit.test.mjs` for the button
rules. Selectors that broke the rule before the check existed sit on a list that only shrinks
(`test/fixtures/ui-debt/`, one file per feature, each entry with its value). The same folder holds the guide's own
shrink-only lists (`guide-rules.json`: field size overrides, solid pressed toggles, the type scale), which
`test/ui-design-language.test.mjs` reads; there is no other debt list. On a pull request the check also compares the
lists with the base branch's: an entry that is new there (added by hand, swapped in for a fixed one, or with its value
changed) fails, so the lists can only lose entries. `npm run ui:debt` prints the counts per feature, `npm run ui:debt --
--prune` drops entries whose code is gone and lowers that feature's ceiling to what is left (a cleared feature cannot grow back), and `npm run ui:debt -- --move <old.css> <new.css>` follows a moved
stylesheet. Never add an entry by hand and never regenerate the list to make a run pass; fix the CSS. A stale entry
fails the test too, so a cleanup that removes a violation also removes its line. `npm run verify:styles` compares the
computed styles of the pages before and after a stylesheet change (`--base <git ref>`; `--pairs <file>` for markup
pairs), and is the proof that a library change did not move a look.

## Foundations

### Colour (checked)
Every colour is a token in `:root` of `ui/public/shell/self-hosted.css` (served as `/style.css`), written as `light-dark(light, dark)`. Never restate a hex;
a `color-mix()` recipe used twice is a named token (`--btn-hover`, `--red-tint`, …).
| Colour | Tokens | Means | Never |
|---|---|---|---|
| ink | `--ink`, `--ink-2`, `--ink-3` | primary and neutral text; a checked box, a checked radio, an on switch | — |
| green | `--green*` | done, OK, ready, in review | a checked box, an on switch, decoration |
| amber | `--amber*` | needs you, attention, waiting; a PR problem | a brand mark, "not installed", "built-in" |
| red | `--red*` | failed, destructive | a warning that needs no action |
| blue | `--blue*` | information (the Beta chip), in-progress text, links | a status dot (except the route's with-reviewers circle `.rd-route-dot.is-review`), a bar, team policy |
| violet | `--violet*` | Labs only (the merged status dot, a list row's merged glyph `.status-ring.is-merged` with the word beside it `.runs-pr.is-word.is-merged`, the merged run orb and the run page route's merged circle `.rd-route-dot.is-merged` and merged words `.rd-fact-tx.is-merged` are the named exceptions, as is workflow tests' "Can be checked exactly" line under a criterion `.wft-crit-meta.is-exact` and the "Worca suggests" box `.wft-sugg` with its tag `.wft-sugg-tag`, and the "Can be checked exactly" pill `.wft-exact` in Compare by criterion (an exact check, without AI), the run status line's merged fill `.rl[data-tone="merged"] .rl-ink` and the group card's merged line of runs `.rl-runs[data-tone="merged"]` (its fill and its current dot); the Marketplace chat kind tile and dot follow its kind colours, › Marketplace exceptions) | sources, "Official", policy, a badge, a chart series |
| ask blue | `--ask`, `--ask-bg`, `--ask-ink`, `--ask-disc` | asks: the line of runs' dot, pill and badge, and the `?` disc of a group card and the Runs-tab rail (blue, design 2026-12) | any other surface (blue information is `--blue*`) |
| slate | `--slate*` | neutral metadata: a source, "Official", policy (`.badge.slate`) | a state |
| widget orange | `--cwg-accent`, `--cwg-on-accent`, `--cwg-accent-ink`, `--cwg-accent-text`, `--cwg-accent-bg`; the greys `--cwg-fill`, `--cwg-mid`, `--cwg-ink-3` | the cards beside a chat (› Chat widgets): what happens now (a working mark, the step's bubble, the main button), with the greys for a second button, a piece's total and quiet text | any other surface; a done or failed state (grey and ink there) |
Status-dot exceptions: peach = working (it pulses), violet = merged. They are the dots only, never a badge.
Working and needs you must read as two states at dot size; `--peach` stays one orange.
Surfaces: `--panel` page, `--surface` raised, `--field` field and tint fill; `--line` dividers, `--line-2` control borders.
`--row-list-selected` is `--ink` over transparent (no new hue), 8% light and 14% dark: the selected row of the Runs and
Chats lists, one ink step over whatever it sits on, so it reads on the panel and on the Needs-you amber tint alike. Its
PR chips take the `-ink-strong` shades to stay at 4.5:1; that is why light stops at 8% (at 9% the green one drops to
4.43:1 on a selected Needs-you row). `--row-group` is `--ink` at 8% in both modes: the one block over a selected chat or
group with its members open. `--row-selected` (`--ink` at 8%) is the selected, kept or marked row everywhere else.
`--row-open` is 50% of `--row-selected`: the lighter row highlight of a collapsed Runs group whose run is open.

Known drift (left for a later run): amber `badge waiting` on Guardrails' "built-in"
label; blue engine and credential badges. The interface
mode cards (`.lv-card-icon`) tint their icon per level (an illustration, not a state).

### Type (checked)
One scale, no half sizes. Use the tokens; never type a px size that is not a step.
| Token | Size | Line height | For |
|---|---|---|---|
| `--fs-caption` | 11px | 1.5 | chips, badges, counts, captions; the floor (nothing smaller) |
| `--fs-meta` | 12px | 1.5 | secondary text, meta lines, help, table headers, legends, small controls |
| `--fs-body` | 13px | 1.5 | body, rows, fields, buttons, tabs, the page intro |
| `--fs-section` | 15px | 1.25 | section titles (`.section-title`, `.card h2`), 600 |
| `--fs-subpage` | 18px | 1.25 | sub-page titles (`.subpage-title`), 600 |
| `--fs-page` | 22px | 1.25 | page titles (`.page-title`, the run and group page title), 700, -0.02em; the run and group page title is one line, cut with "…" |
| `--fs-stat` | 22px | 1.25 | stat tile values |
| `--fs-display` | 28px | 1.25 | the run page's headline and numerals |
| `--fs-hero` | 32px | 1.25 | the Chat home hero (22px under 760px) |
| `--fs-figure` | 44px | 1.1 | a chat widget piece's figure (the cells' count, a long clock), and nothing else |
| `--fs-clock` | 64px | 1.1 | a chat widget card's clock, and nothing else |
`--lh-body` is 1.5 and `--lh-title` is 1.25. A subsection or field label is 13px / 600. Relative sizes are allowed
only for code inside text (`.92em`) and the workflow graph's zoom (`calc(… * var(--gv-scale))`). Drift that later
slices remove is listed in `test/fixtures/ui-debt/guide-rules.json` under `typeScale`; that list only shrinks.
Sentence case everywhere: no UPPERCASE kickers (checked). Mono only for code, branches and diffs (ids only in
tooltips), never for plain values such as "On · 356 runs" or "Synced 9 min ago".

### Spacing
A 4px grid: 4, 8, 12, 16, 24, 32. Rows pad 8–12px vertically. Phones (under 600px) use one 16px gutter.
`--pad-card` (24px) pads every card and dialog; `--pad-tile` (16px) pads stat tiles, run tiles and
list cards. Chat message cards keep their own.
Two bar heights, border included, keep the page's lines on one row: `--topnav-h` (48px) for the top bar, the
sidebar's logo row and the tool panel's tab strip; `--chat-head-h` (52px) for the chat head and, on the Chat page only
(`body.view-chat`), the first bar of each tool under that strip (Terminal, Browser, Files, Changes; Design's stage head
has it everywhere). Bars that wrap take it as a `min-height`. Beside other pages the first bars keep their content
size: the run pages' `.rd-bar` is padding-sized, and a 52px bar would end one pixel off its line.

### Corners (checked)
| Token | Value | For |
|---|---|---|
| `--r-xs` | 4px | chips, badges, tags, inner segments |
| `--r-sm` | 6px | buttons, fields, segmented controls, filter chips, menu items, highlighted list rows |
| `--r-md` | 8px | cards, dialogs, menus, popovers |
| `--r-lg` | 12px | the chat composer, the raised chat cards, the run page's cards, the live strip, and the group page's card `.gcard` and Runs rail `.gruns` |
| `--r-widget` | 28px | a card beside a chat: `.chat-widget`, `.chat-run-card` |
The 12px corner is on the chat composer shell, the raised chat card (`.rpc-card`), on the run page on `.rov-card` and
`.rov-strip`, and on the
conversation's live strip (`.chat-live-strip`), by name and nowhere else (the Task tab's card stays 8px). The 28px
corner is the chat widget cards' own (› Chat widgets), by exact selector and nowhere else. A run group beside a
chat (`.chat-run-group`) has no corner: it draws no outline. Dots, avatars, spinners, radios and switch
knobs may be round; the switch track is a pill. The run page's status line
(`.rl-`) also draws its track, fills, bubble, task cells and round chip as pills (an open question for the owner), and
the chat widget cards draw their bars, round marks, a folded run and the chip as pills (a
selector that starts with a class of the widget column's own). A button is never drawn that way by feature CSS: the
pill button is the library's `.btn-pill` (› Button), on the cards beside a chat and the Schedules page alike. The
Schedules page draws its other pills and 12-20px cards on selectors that start with its own `.sx-` class
(› Schedules page). A
highlighted list row (selected, Needs you) takes the 6px corner and drops its own divider, like a sidebar nav item.

### Sizes (checked)
| Size | Height | For |
|---|---|---|
| small | 28px | `.btn-sm`, `.input-sm`, `.select-sm`, segmented buttons, filter chips, list-row actions |
| medium | 32px | `.btn`, fields, tabs, page and dialog actions |
| large | 40px | `.btn-lg`: at most one per view (Start run) |
The three heights are tokens in `:root` (`ui/public/shell/self-hosted.css`): `--h-sm` 28px, `--h-md` 32px, `--h-lg` 40px.
The library rules for `.btn` and its sizes, `.btn-pill`, `.tab`, `.seg button`, `.filter-chip` and the fields use them; the
touch floor (`min-height:40px`) stays a literal. Feature CSS may not redefine them.
A fourth height, the pill, is a shape and not a size: `.btn-pill` is 40px and fully round, and it takes the place of
`.btn-sm` / `.btn-lg` on that button (› Button).
Touch screens raise every button to 40px. Fields stay 32px on touch screens; Settings stacks them under 560px of container width.

### Shadows (checked)
None at rest. Only floating surfaces (menus, popovers, dialogs, the dock) use `--shadow-menu`, `--shadow-pop`,
`--shadow-sheet` and `--shadow-dock`; `--shadow-raised` on the raised chat cards only (› Raised chat cards);
`--shadow-widget` on the cards beside a chat only (`.chat-widget`, `.chat-run-card`; › Chat widgets).

### Focus
`outline:2px solid var(--ink); outline-offset:2px` on `:focus-visible`; tabs and rows use an inset `-2px` offset. A
script-focused control (a page that focuses its way back on open, a menu handing focus back to its trigger) hides the
ring for every button, link, summary, tab, switch and `[tabindex]` while `data-input="pointer"`; a keydown brings it
back. Only a key that moves or acts on focus counts (Tab, the arrows, Enter, Space or Escape outside a field): typing,
Enter in a field and a modifier alone keep the pointer mode (`ui/public/input-mode.mjs`). Fields keep their ink border
on focus. Rings sit on `:focus-visible`, never on `:focus`.
A divided list with list keys (`ui/public/list-keys.mjs`, the Runs list and the Chats column) is one Tab stop with a
moving focus (`ui/public/list-dom.mjs`, the one module both lists use): rows and foldable section heads take ↑ ↓ / J K,
their ⌄, ⋯ and checkbox are `tabindex="-1"`.

### Motion
Motion shows a change of state and never decorates: short fades, no slide, bounce, count-up, spinner or skeleton, and
nothing that runs without a state change; under reduced motion it stops. The named exceptions are the away screensaver (it starts after the idle time chosen in Settings › Appearance (off by default) and is off under reduced motion) and the Design stage (› Design stage exceptions), and the run page's status line (`.rl-`: its bubble glides any distance, drops and rises with an overshoot, its running bubble pulses and its lit task cell breathes; all of it is off under reduced motion). The cells beside a chat breathe too: a `work` cell (`.chat-cell[data-state="work"]`, the checks of a run's card in the widget column, the conversation's strip) fades to half and back while that check runs, and stands still under reduced motion. The Schedules page's running mark (`.sx-live-dot`, › Schedules page) sends out a halo while the run it marks works, and stands still under reduced motion.

## Components
### Button (checked)
`.btn` + one size (`.btn-sm`, `.btn-lg`) + one variant (`.btn-primary`, `.btn-quiet`, `.btn-danger`); `.btn-icon` is
square. One primary per group.
Labels of 1–3 words, verb first. Icons come from `icon(doc, 'plus')`
(`ui/public/icons.mjs`), never a typed "+", "×" or "▾" (checked). The `eye` glyph is used only by the View PR ▾ menu's
Watch item and the route's idle `Watching` button. `.info-tip` is a 28px square like `.btn-sm.btn-icon`; a
button outside `.btn` must be a shared control or a row a person opens (checked by the stray audit). The composer's
disabled Save keeps its ink fill at 70% opacity, not the 45% grey of other disabled buttons, so it still reads as the
primary.
The pill: `.btn.btn-pill` is 40px high, fully round (`--r-pill`), 13px, and replaces the size (no `.btn-sm` or
`.btn-lg` beside it; `.btn-pill.btn-icon` is a 40px circle). Its padding is 16px with an
8px gap, on every pill: there is no other step. Two tones colour a pill for the
cards beside a chat and the Schedules page: `.btn-soft` (the raised grey, `--cwg-fill`) and `.btn-accent` (the accent,
`--cwg-accent`); both have no border and weigh 600. `.btn-primary` stays beside `.btn-accent`, so the toast and the
one-primary rule still see the main action. A tone has two states of its own: held (`aria-disabled="true"`, never
`disabled`, so the focus stays) and starting (`data-state="starting"` or `aria-busy="true"`, the accent's tint). Neither
has a hover look. Feature CSS may place a pill (flex, `min-width`, margin), not paint it: no height, padding, corner,
colour or weight of its own.
A quiet button that opens the page you are on carries `aria-current="page"` and wears the sidebar's selection look (`--side-sel-bg` fill, `--side-sel-ink` text), the same as the main menu's open row.
Two states. `.btn-quiet.is-danger` is a quiet button in `--red-ink-strong` that stays red on hover. `.btn.is-picked` is a
button that holds a pick (the Any day button while a day is picked). It wears the house's pressed look, as a pressed filter
chip does: `--field` fill, an ink edge, ink text, 600. Solid ink stays the primary's. The Needs you cards' buttons are plain
pills (`.btn.btn-pill`, one `.btn-primary`): there is no tone for a button on an amber card.
Add a variant, size, shape or tone to the library itself, never to a feature's CSS: the CSS in `design-system/`, the
component's entry in `tools/kit/registry.mjs`, this section and a test, in one change (the `worca-ui` skill lists them).
### Copy button (checked)
Every button that puts text on the clipboard is the one copy button, built by `copyButton(doc, { name, label?, title?,
cls? })` in `ui/public/copy-button.mjs` (static markup: `.btn.btn-sm.btn-quiet.copy-btn` with `copyIconsHtml()`'s three
glyphs). The branch name in the run head is the model.
1. Look. A quiet 28px button with a 14px `copy` glyph. When the copied text is shown and is the thing to copy (a
   branch name, a worktree path, the Copilot device code), it is the label, in mono beside the glyph, and the text
   itself is the button. Otherwise the button is an icon square (`.btn-icon`), never a typed "Copy"/"copy" label, and
   it sits next to what it copies.
2. Name. `aria-label` says what it does, verb first, sentence case: `Copy branch name`, `Copy the visible log lines`,
   `Copy path`, `Copy command`. The title is the same, or the full text when the label is shortened.
3. Feedback. Through `copyFromButton(btn, text)` only, the same on every copy button: for 1200 ms the glyph turns into
   a `--green-ink` tick followed by a green `Copied` caption (12px sans, `.copy-btn-msg`, inside the button), and the
   title says `Copied` (`.copied`). A failed write or empty text shows a `--red-ink-strong` × and the reason as the
   caption and title (`Copy failed`, `Nothing to copy`; `.copy-miss`). An icon square widens to hold its caption for
   that window. The outcome is also said to screen readers through one polite `#copy-live` status region (the
   caption is not read: the aria-label names the button). The label never changes and no toast is raised for success.
4. A failure the person must act on (the text is needed elsewhere: a command to run, a path, a sign-in code) also goes
   to the surface's status line, which outlasts the 1200 ms flash, and says what to do instead ("Type ABCD-1234 on
   GitHub instead", "select it and copy it by hand"). A failure with nothing to do (the Logs bar) needs only the flash.
5. Labelled actions. A copy that is one of a row of worded actions keeps its words: `copyButton(doc, { name,
   action: true })` is a secondary `.btn-sm` reading glyph + name (Run Actions' `Copy command`, beside Check out,
   VS Code, Terminal), and while the tick shows, `Copied` takes the words' place; the feedback and failure rules above
   are unchanged. Not copy buttons at all: menu items ("Copy Markdown", "Copy PR link") and a dialog's footer actions
   (the report dialog's `Copy JSON`, the team policy's `Copy for PR`), which keep their words, in sentence case.
A copy-labelled `.btn` that is not a `.copy-btn`, or a `.copied` toggled outside `copy-button.mjs`, fails
`test/ui-copy-button.test.mjs`.
### PR controls (checked)
Every pull request button and link looks the same everywhere (`test/ui-pr-controls.test.mjs`).
1. Variant. Create PR and Push are the ship actions: `.btn.btn-primary`. View PR is navigation: a plain secondary
   `.btn`, for an open PR and a merged one alike. Nothing is a custom pill.
2. Size by context. On a page (the run pages' header group, the History Details header, the Create PR dialog) `.btn`,
   32px; the run pages' bar brings the buttons `syncActions` makes up to the same 32px. Inside a card or the group
   page's bar (the run's card beside a chat, the Chat pull request card, the group page bar buttons that `syncActions` makes)
   `.btn.btn-sm`, 28px. Never full width (`.btn-block`).
3. Icon. Every PR button leads with one glyph from `icon(doc, name, size)` (`ui/public/icons.mjs`): 16px on `.btn`,
   14px on `.btn-sm`. Create PR `pr-create`; View PR `pull-request` while the PR is open, `merge` once merged; Push
   `arrow-up`.
4. Labels. The words come from `ui/public/ship-words.mjs`. "Create PR" makes PRs everywhere; "View PR" goes to one PR
   (a menu item names it: "View PR #812"); "View PRs ▾" lists several; "Ship" is a status word ("Ready to ship"), never
   a button. Push says the header's `Push main` (the source branch). Buttons, menu items, aria-labels and dialog titles
   say "PR"; "pull request" only in headings and sentences; "open" is not a PR verb. The Create PR dialog's title equals
   its confirm ("Create PR", "Create 2 PRs"). Its zones, in order: Into (remote and branch on one row, the branch alone
   with one remote), Pull requests (a chain or a user group only: One / N stacked, or N separate for a user group, the suggestion under them;
   a disabled One has its reason beside it in `.shipit-prs-one-why`, as in "A run already has a PR", while N stacked
   stays enabled), Title and description (with Draft), After it opens (Watch PR, Release). Its footer: a divider,
   then Cancel and the primary on the right; "Try it first" is a secondary `.btn` on the left; one primary. Field
   labels in it are nouns ("Into", "Push remote", "Draft").
5. Links. A PR text link (`.rd-prs-link`, the route's PR link `.rd-fact-link`, `.ask-prcard-link`, `.hd-pr-repo-link`) is
   `--blue-ink-strong`, weight 600.
Placement: on the run pages the PR control sits in the header's finished-run group at every level (`.rd-bar-result`,
between Stop and ⋯ on the title row: the Try it step, then the `.rd-pr-slot`, a workspace's Create PR, and Report on a
failed run), with at most one primary (run page restyle 10). Try it stays while a pull request is open; a merged one has
none. The branch's own buttons (Publish /
Push changes, Update, Re-check, Fix in terminal, How to merge, Link remote, Discard / Apply to folder) are the head's
button group (`.rd-head-acts`). Fix conflicts, Ask for changes and kept work's Discard / Apply to branch are the row
that needs you's (`.rov-need`, below), not the head's. The head's group ends the current row of "Where the work is"
(`.rd-route-row.has-acts`; a folded route's one line), so every button of the branch is in that box; under 420px of
route width it wraps under the row, on the text's edge. A card with no route keeps the group in its head
(`.rd-sheet-head`), centred on the status line. The head draws no split of its own now (`.rd-head-split` waits for
run 8); it keeps "Fix in terminal" as its own button only where the row does not offer it in its
`Fix conflicts │ ▾`. View PR is a split button `View PR │ ▾`
(`.btn-split.mini.rd-pr-split`): the main half opens the PR, the ▾ (PR scope) holds Watch (Advanced and above), Copy PR
link and Fix conflicts (while the PR conflicts). A workspace run has one `View PRs ▾` button that lists each member's PR.
The group page draws the same buttons in its card's action row (`.gcard-act`, at the right of the state's own answer):
Create PR, View PR ▾ or View PRs ▾; View PRs ▾ holds each PR, then Watch PRs and Copy PR links.
A user group's dialog offers One / N separate; One waits on the combine check (`The 3 runs combine without conflicts`,
or why it is off) and ships from a new branch named after the group.
On a run page the header's finished-run group is the bar's one PR-related place (run page restyle 10 reversed "nothing
PR-related in the bar" for the run page only); there is no PR bar, and the PR's checks and Watch words are the route's
pull request row. Runs list PR chips (`.runs-pr`) are chips, not PR controls.
### Field
`.input` / `.select` / text, number and select elements: 32px, 13px, `--field` fill, 6px corner, ink border on focus.
`.input-sm` / `.select-sm`: 28px, 12px. `.select-fit` on a `.select` inside a `.drow-control` sizes it to its content
instead of 240px, for short fixed choices such as "Start after"; it stays right-aligned with the switches and segmented
controls above it. A textarea grows; it keeps the same fill, corner and padding sides. Search, url, email,
password and date inputs follow the same field; each joins the base rule when its screen moves.
`.textarea-lg` is a task box (84px, 12px 14px, the 12px card corner, a `--line-2` edge: the field's own edge is clear in light). It
follows the textarea's `min-height` at the same specificity; the focus rule is higher, so the ink edge needs nothing restated.
`.input-strong` (15px / 600) and `.select-strong` (600) are for a value read at a glance, a clock time or a day of the month.
`.hint-box` turns a `.hint.warn` into an amber box (`--amber-wash` fill, `--amber-line` edge, 6px corner).
### Switch (checked)
One switch, `.switch`: a 32×18 `--r-pill` track and a 14px round knob that is always visible. Off is `--switch-off` with
the `--knob` knob; on is `--ink` with the `--on-ink` knob, never green. Disabled or locked: no opacity fade; the track
turns `--field` with a 1px `--line-2` ring and an `--ink-3` knob (off), or `--ink-3` with a `--panel` knob (on). A locked
switch shows its reason as a 12px `--ink-2` line (`.switch-why`) and in the row's tooltip. Two drivers paint the same
pixels: a real checkbox built by `makeSwitch` (`ui/public/switch.mjs`: `input.sw-input[role="switch"]` + `span.switch`),
and a `role="switch"` element that carries `.on` / `aria-checked`. Labels are 13px / 500 sans (`.switch-label`), help
12px. A setting or option that is on or off is a switch; a checkbox only picks items from a list, is a "No cap" /
"Never" / "No away hours" / "Only between" opt-out or opt-in next to a field, or is a one-time consent. Known drift: the
extension sidebar's own settings checkbox (`.wx-settings-check`) keeps its native look until the sidebar run.
### Checkbox and radio (checked)
A checked checkbox and a checked radio fill `--ink`, never green; the tick is the page colour (`--tick`, `--tick-dash`).
A disabled checked box fills `--seq`. A selected option row (`.opt-row`, `.chip-select label`) takes the `--field` fill and
an ink border.
Requirements' pressed toggles are the one green on/off: a pressed Confirm on an assumption (`.req-confirm`) takes a green
outline and green text, and a Files for the run chip that goes with the run (`.req-fpick.on`) a green outline and a check
on `--panel`; neither is ever green-filled.
### Segmented control
`.seg`: one `--field` container, 28px / 13px buttons, the selected one `--surface`. `.seg-sm` is the same size.
The run log's Summaries / Raw switch (`.log-view-seg`, flag `commandSummaries`) is a `.seg-sm` in the Logs bar and the step
log drawer head. A summarised line's `title` shows the command on hover; that is a mouse convenience, and Raw is the
accessible path to the command. With the switch, Open in Logs and × in the drawer head never shrink; the title ellipsizes.
At 480px and below, the drawer head puts the step title on its own row and keeps the switch, Open in Logs and × together
on the row below, with 7px switch padding (a 311px History drawer leaves 283px). The Logs bar wraps while the switch
shows, so its selects keep their content width and search shares the switch row with copy.
### Tabs
`.tabs` / `.tab`: underline tabs, 32px, never boxed (checked).
Overflow under "More" is opt-in per row (`initDetailTabs` `overflow`); only the run pages use it. Every shown tab sits
on the one line, in table order: Overview, Task, Diff / Changes, Artifacts, Memory (a run that changed memory; a
brain icon), Actions, Workflow, Q&A, Logs, Sessions, Agents. "More" appears only when the line does not hold them all
(`tab-fold.mjs`, by measured width; no setting and no
level rule): the tabs fold into it one at a time from the right end, until the line fits. They come back in reverse order
as the width grows, and "More" goes away with the last of them. The line never wraps and never scrolls. "More" is a
`.tab`-styled button (`.tab-more`, never `role=tab`) with a 12px `chevron-down` and `aria-haspopup="menu"`, opening the
shared menu (`toggleMenu`): one row per folded tab with its icon, its name
and its count as the hint. Overview, the open tab and "More" are never folded: an open tab past the fold point is the
last one on the line, just before "More". The label is "More", never "…", which is the run's ⋯ menu.
A tab's count (`.rd-tab-badge`, `.hd-tab-badge`) shows at every width. While a live run's
questions wait, Q&A counts them in amber (`.is-attn`: `--amber-ink-strong` on `--amber-bg`); the open tab's count is
blue, as every open count is, and a folded Q&A gives its count to More's row without the amber.
The group page's tabs (Runs, Decisions, Logs; Logs at Expert) do not fold.
### Filter chip
`.filter-chip` (`aria-pressed`): 28px, 12px / 500, 1px `--line-2` border, 6px corner. Selected: `--field` fill, ink
border, ink text. Never a solid ink fill. A count sits in `.n`. It is the only filter chip: `mv-filter`, `wfl-chip`,
`proj-fchip` and `mcp-chip` are gone (checked).
`.filter-chip-pill` is the dialog's chip: 40px, 13px on `--panel` in `--ink`, 14px sides, the pill corner, 600 when pressed.
`.filter-chip-round` makes it a 40px circle (a day of the week). Both set what the base chip lacks and nothing else.
### Calendar day
`.day-cell`: one 40px day of a calendar, a button holding the number and, under it, a row of marks. States: `.is-today` (a
`--hover` fill, 600), `.is-other` (a day of the last or next month, `--ink-2`) and the picked day, `aria-pressed="true"`: a
selected filter (`--field` fill, a 1px ink edge, 600), never solid ink. The keyboard ring is inset. The page keeps its own
layout class (`.sx-cal-day`) for scripts.
### Time pill
`.time-pill`: a start time as a round chip, 12px / 500, 4px 12px, on the page colour. `.on-field` is for one on a `--field` box
(it takes the `--panel` fill); `.is-next` is the first start, solid ink. `.is-next` follows `.on-field` at the same specificity.
### Chips and badges
One chip: 18px, 11px / 500 sans, 4px corner, filled, no border (checked). The Labs (violet) and Beta (blue) flag chips are
the reference size. Colour carries meaning only. The "Suggested" chip on the New run form's title and branch (`.sn-chip`, Smart run naming) is a permitted Labs-violet use: the whole feature is a Labs feature. Tag chips (`.tag-chip`), the Projects sync pill (`.ps-pill`), the
Chat command card's state (`.ask-cmd-pill`), the Team policy tab count (`.tp-tab-badge`) are the same chip; on the
active tab the count turns neutral (`--line-2` fill, ink text). A chat command in summary mode (flag `commandSummaries`) shows the runs status dot and no state chip; a lone command is a line like that head (its summary · time ›, no card, no dot) that opens to its detail; consecutive commands share one card under a quiet disclosure head (`--ink-2`, `--hover`, › turning down), folded until the person opens it (a failure shows only as the red `N failed`; a running group puts Stop beside the head), with the rows split by one `--line`; an opened command uses `--field` boxes (command, folder chip, output panel); the full card keeps `.ask-cmd-pill`. The missing-key slot is the one outlined chip: a 1px dashed
`--amber` outline on a transparent fill. A removable chip's × is a 14px quiet button inside the chip. A source, "Official"
or a policy origin is `.badge.slate`; "not installed" and "built-in" are grey.
Agent readiness (`ui/public/readiness-chip.mjs`) uses the same chip: the project row and page header chip (`.badge.pl-rd`:
"Agent-ready" green, "Partly ready" amber, "Not agent-ready" red) and the popover's level labels (`.badge.rd-lbl`, grey for
"Not used"). Amber and red take the `-ink-strong` text shade, and a not-ready chip ends in a solid count of open problems
(`.rd-n`). A failing check leads with `.issue-sev` (Must fix red, Should fix amber, Advice blue), never a dot: a dot is a
state. The passed and ignored boxes are `.disclosure` with the `check` and `none` icons.
Badge tones (`ui/public/design-system/badges.css`): `.badge.grey` (the default), `.slate`, `.green`, `.amber`, `.red`,
`.blue`, `.peach`, `.violet`. The state names are aliases of them: `.done` is green, `.running` peach, `.error` and
`.stopped` red, `.waiting` and `.paused` amber. `.peach` is new as a name; it is what `.running` has always drawn.
`.is-strong` (beside a tone) swaps the text to that tone's `-ink-strong` shade for small text; the fill stays.
`.badge.violet` draws the slate fill and ink, not the Labs violet, and keeps doing so (changing it would be a
redesign). No existing tone changed colour.
### Status dot and symbols (checked)
A dot is the state: peach working (pulses), grey paused or waiting, green ready, violet merged. Needs you is an amber
"?" only when Worca asks; a PR problem is a plain amber dot with the reason in the PR chip; failed is a red "!".
An idle chat shows the chat bubble line icon in the dot's place (`ui/public/status-dot.mjs`). This table lists every
`.status-dot.is-*` modifier, and
`test/ui-design-language.test.mjs` fails when the CSS has one without a row.

| Dot | Class | Means |
|---|---|---|
| peach | `.status-dot.is-peach` | working or starting |
| pulse | `.status-dot.is-pulse` | the only motion: a live run (none under reduced motion) |
| amber | `.status-dot.is-amber` | needs you: the "?" while Worca asks, a plain dot for a PR problem |
| red | `.status-dot.is-red` | failed, with the "!" |
| green | `.status-dot.is-green` | ready, in review or done |
| ask disc | `.status-dot.is-ask` | a run that asks, on a group card's rail and Runs tab: 14px `--ask-disc` disc with a "?" in `--on-signal` |
| check | `.status-dot.is-check` | a done member on the group page's rail: a bare 14px check (stroke 2.4) in `--ink`, no fill |
| green check | `.status-dot.is-done-check` | done, on a row where no word follows the mark: a chat widget's row; 16px, a dark check on `--green` |
| violet | `.status-dot.is-violet` | merged |
| grey | `.status-dot.is-grey` | paused; an idle chat |
| dark grey | `.status-dot.is-dark-grey` | stopped |
| grey ring | `.status-dot.is-grey-ring` | waiting; a session that has not started (Sessions tab) |
| dashed ring | `.status-dot.is-todo` | a plan not yet planned: a planning run's Plans card (chat widgets' `todo` mark) |

### Status ring (checked)
On a list row (the Runs list, and the runs under a chat in the Chats list) a run's state is a ring in the dot's place:
it fills clockwise from the top as the workflow's real steps finish. `src/shared/run-ring.mjs` is the model
(`runRing`, `groupRing`), `ui/public/status-ring.mjs` the painter; `test/ui-status-ring.test.mjs` checks one drawing
per form. 16px on a top row, 14px on a nested run. The fill is the finished steps, plus the share of each step that
began (its finished tasks out of all its tasks, else half a step), out of all steps; a step that sent work back is not
finished until it ran again. A group's ring is the average of its runs'. Nothing is drawn under a row.

| Form | Class | Looks |
|---|---|---|
| starting | `.status-ring.is-starting` | an empty ring with a peach centre dot; pulses |
| working | `.status-ring.is-working` | a peach arc on a faint track; pulses (opacity only, none under reduced motion) |
| paused | `.status-ring.is-paused` | a grey-blue (`--slate`) arc with pause bars |
| stopped | `.status-ring.is-stopped` | a dark (`--ink-2`) arc with a small square |
| waiting | `.status-ring.is-waiting` | a thin dashed `--ink-3` ring |
| finished | `.status-ring.is-finished` | a thin (1.5px) full `--green` ring with a check (ready to ship, or a run with nothing to ship) |
| in review | `.status-ring.is-in-review` | the pull request glyph in `--green-ink`, no ring |
| merged | `.status-ring.is-merged` | the merge glyph in `--violet-ink`, no ring |

Needs you and Failed are not ring forms: the row keeps the status dot's "?" and "!", at the ring's size. A finished run
its PR raises (conflicts, failing checks) keeps the plain amber dot, and a PR nobody read its muted icon. A chat row
and a topic group keep their own icon. The ring names itself for a screen reader ("Working, 56% of its steps done").
A row whose ring is the pull request's glyph shows its PR chip as the word alone (`.runs-pr.is-word`; Merged in
`--violet-ink`).

### Stat tiles (checked)
A row of number tiles, each the value above its label. The module is `ui/public/stat-tiles.mjs`: `statTiles(doc, tiles)`
builds the row from `{ value, label, cls?, title?, href? }` specs. No page hosts the tiles right now: the run pages
draw their numbers in the Progress card (see Run page cards), and the feature page's Overview card left with the old
Shaper. Tested by `test/ui-stat-tiles.test.mjs`.

Rules: tiles hold numbers only, never an id or a sentence; the label sits under the value. Tiles stand in one row while
they fit (columns of at least 96px) and wrap when the host is narrow, 2 × 2 for four tiles. There is no cost tile
before there is a cost. A tile is read, never pressed: the builder can wrap one as a link, and no page passes one now.
Tokens: the tile is `--field` with `--r-ctrl`, the value `--fs-stat` bold in tabular figures, the label `--fs-meta` in
`--ink-2`; no motion, no shadow, no theme rule.

| Part | Class | Means |
|---|---|---|
| row | `.rd-stats` | the grid of tiles; `data-n` holds the tile count |
| link | `.rd-stat-link` | a tile wrapped as a link, the text colour kept; no page passes one now |

### Usage rings
The avatar draws only the session and long-window rings (`ui/public/usage-view.mjs`), each in one tone (`--ink-2`,
`--amber` at the warning line, `--red` full at the limit); spend is never a ring there, it lives in the account menu's
spend card.
### Card head
The first line of a card is its headline. When the page title sits above the card (the group page), the state is the
headline: `.run-status-word`, 1–3 words at `--fs-section` / 600 / `--lh-title`, never truncated, the status dot centred
on it and the head buttons centred on its line (`.rd-sheet-head`, `--rd-word-line`). Under it,
`.run-status-detail`: 12px `--ink-2`, at most 2 lines (the whole text as its tooltip), and only what no row below says
("not in dev yet", "Failed · Build · Implementation" → "Build · Implementation", "14 files changed in a copy",
"conflicts with dev", GitHub's verdict); absent otherwise. A reason that leads somewhere is the status itself as one
`.run-status-link` in `.run-status-detail` (the word is hidden, and neither carries a tooltip).

On the run page the state is not the card's: the header's state line under the title says it on every tab
(`.run-state-line`: the dot or symbol, the state word at 13px / 600, then "· step" in `--ink-2`, then the facts,
"· project · started 13:21" in `--ink-2` (a saved run's day and clock, with no "started"), then the chips: the person
on a shared deployment, then the run's Folder or No project chip; one line, the facts cut with "…" first, then the
step). The step is the one the run status line's bubble is on, and none while it has no bubble; a run
whose line has no steps keeps the step it said (see Run status line). Since run page restyle run 06 the state line
also says the reason, a timing or a verdict for every run ("Paused · cost limit", "Needs you · conflicts with dev",
"Ready to ship · not in dev yet"). Since run 09 the Overview reads as drawn, the mark, the word, the project and the
time: the step and the reason hide while it is the open tab and show on every other tab. The line's name for a screen
reader (`data-text`) is the state, the step and the reason, never the facts. Since run 08 the card has no status block: it starts with Progress (`.rov-lead`: the
headline says the state once, then Time and Cost, then the run status line, or for a line with no steps the old stage
bar, `.rov-oldbar`), the role reviews are the Now card's rows, and the branch's own buttons end the route's current row, or,
with no route, sit in the Where the work is card's head; the finished run's buttons are the header's (see Run header). While a question waits, only the state line leads to it. The
state line and the headline are painted from one model, so their words and colour cannot differ.

A card with its own title keeps the state at 13px / 600 under it. Its head is one row centred on the title's line box (no
margin on the title, no nudge on the dot), the project is the meta line right under it, and a single run's title has
no kind chip, as the run page title, whose state line under it carries the Folder or No project chip (a PR fix run's
fix line leads with "PR fix run"); a group keeps its chip
(`Chain`, `Run sequence`), as the group page title. Titles are static or short ("Change Away mode?"); dynamic
names go in the target or meta line (`.ask-mcard-target`); a title that can still grow (a run or feature name) gets
an ellipsis and its text as a tooltip. Chips say the kind or state once; the line after a chip never repeats its word.

### Run header
The run page's header row (`.rd-bar-end`, live and saved, ending the title row)
reads the tools, Run after, the run's state buttons, the finished run's buttons, then ⋯ (run page restyle 09
and 10). The tools are the tool
panel's strip, Terminal, Browser and Files (Design when it shows), drawn as one joined group of 32px icons: each icon
draws its own edge, neighbours overlap by 1px so one `--line` divider shows, and only the group's outer corners are
`--r-sm`; the tool panel's Overview icon is not shown there. The group follows the run screen, not the window: under
760px of the `rd` container it hides and ⋯ lists the tools. Run after (Advanced)
shows on every run and is never a ⋯ item. Resume is the view's one primary wherever it shows (its
caret too); Stop is a plain `.btn` with a red glyph. While a question waits its card above the tabs holds the one
primary: the bar has no Answer. The finished run's buttons (`.rd-bar-result`, run page
restyle 10) are the Try it step, then the pull request control (Create PR, Push or View PR │ ▾; a workspace's View PRs ▾,
then its Create PR while one is due), and Report on a failed run (never primary), at every level, at most one primary.
The row never wraps: the group gives way with "…" and the ▾ never shrinks.

### Route
The run page's read-only "Where the work is" route (`.rd-route`, `ui/public/run-head.mjs` `routeModel` /
`renderRoute`), in the Where the work is card (`.rov-where`), at every level from the start of the run. The card's
title (`h2.rov-title`, "Where the work is") names the card and the `ol` (`aria-labelledby`, the route's own id,
`routeLabelId`); the run pages pass it as `labelEl`, so the route draws no label of its own. One row per place the
work passes through, in order: the PR path (the run's branch → Pull request →
where it lands), the Push path (the source branch, after the run's own branch when it was not merged back → the remote,
`remote/source`), a Folder run (The run's copy → the project folder) and a workspace (one row per member: its name, then
`branch → target` in mono; an unchanged member reads "No changes in this repository"). Where a chain's run
lands is the chain's base (`landingOf`), never the previous run's branch; while the group lists load it reads "The
base branch". Each row is a 28px circle (`.rd-route-dot`: a 14px `icons.mjs` icon for the kind of place, `git`,
`pull-request`, `merge`, `remote` or `folder`, sized by `renderRoute`'s `iconSize`; a 2px ring in the state's colour, its
`aria-label` the state word), the place (mono names truncate with an ellipsis, the full name in `title`) on the circle's
line, and one quiet 12px `--ink-2` status line (`.rd-route-second`, it wraps); 16px between rows. States: working peach
(pulses), paused slate (a parked run's branch), done green, problem amber, review green (with reviewers), failed red,
merged violet, closed slate, future a hollow `--line-2` ring. A 2px dotted `--line-2` connector runs under each circle
but the last, solid `--green` between two done or merged rows (`.is-linked`; after a merged pull request too). The
current row (`aria-current="step"`) is the first row in progress, needing someone or failed, else the last row that is
not future. A branch line is its parts joined by " · ", the first capitalised: "Agents are working here" ("Builds on
Run 2 · agents are working here"), "Agents pick up here when it resumes", "Changes done · published to origin".
The run's own branch row carries the copy button (`.rd-route-copy`, `.btn.btn-sm.btn-quiet`, never shrinks; `margin-block:-4px`
keeps the place line short so the name centres on its circle; the copied tick as `.hd-branch-copy`). The status lines hold what the facts rows used to: the checks line in its colour
(`--green-ink` passed, `--blue-ink` running, `--amber-ink` failed), Download patch, `Commit it yourself` and `Watching`
(a ▾ opener at Advanced and up) as `button.rd-fact-act`, View fix run, and a failed Resolve's error on its own line.
The route's pull request is its `owner/repo#N` link alone (`.rd-fact-link`): the circle and
the status line carry its state, so it has no `prChip`; the Runs list keeps the `prChip` with its state word, since a
list row has no circle. An open PR's line reads "Open", then the checks line and the watch words, then GitHub's
verdict ("waiting for a review"), or, while it conflicts, "conflicts with dev" in `--amber-ink` in the verdict's
place; a merged one reads "Merged" (the violet state), a closed one "Closed without merging". Before a pull request
exists its stop reads the run's PR policy (`prStopLine`, the policy read by `pr-auto-view.mjs` `loadRunPrAuto`), so
the run page has no Pull request fact row: nothing while a live run's policy is unread, "Not opened by this run ·
Worca default" for a run that opens none, "Opens when the changes are done · Project setting" (or "as a draft")
while it works, a run sequence member's "Opened by the run sequence", an exempt run's
reason, and once it finished its outcome ("Not opened: <reason>", or the reason it waits). Without a pull request
the landing reads "Lands here when a pull request is merged". The run pages never fold the route (`fold: false`):
every stop shows at every state. `renderRoute` keeps its fold for a caller that does not pass `fold: false` (one line,
`.rd-route-fold`, with a `Show route` / `Hide route` toggle, `.rd-route-toggle`).
### Line of runs (`.rl-runs`)
The group page's progress (`ui/public/runs-line.mjs`, the words and the model in `src/shared/run-group-words.mjs`
`runsLineOf` and `stageLineOf`). One dot per run on a 6px `--line-2` track, joined by a fill that reaches the current
dot, with the run's number under each dot and the current run's name in a pill above its dot. Every class starts
`rl-runs`, so no rule reaches the chat's `.rl` line.
- **Sizes.** Full: 82px high (the track at 38px, the pill 32px above it, the numbers at 60px). `data-bubble="off"`: 50px,
  no pill. `data-size="mini"` and `"row"`: 12px, a 4px track, 3px dots and an 8px current dot, no numbers and no pill: the
  current run's own stages beside its row on the Runs tab.
- **Dots.** A todo dot is 4px, a done dot the same in `--panel`, the current dot 10px in the tone with a 2.5px `--panel` ring.
- **Tones** (`data-tone`): working peach, asks the ask blue (`--ask*`), failed red, stopped, paused and waiting `--ink-2`,
  done and review a green fill, merged violet (the fill and the current dot only). The pill has a 1.5px outline in the tone
  and a 3px halo of it at 20%; a working pill breathes (`rl-halo`, 2s) except under reduced motion.
- **Numbers thin out.** At 20 runs and 358px, only 1, 5, 10, 12, 15 and 20 are shown (the first, the last, the current,
  and every fifth number, once a slot is under 22px); the rest are `hidden`, never dropped from the DOM.
- **Alignment.** The pill centres on its dot, and slides to `data-align="start"` or `"end"` so it never leaves the line.
- A repaint with the same line writes nothing (`keepUnchanged`).

### Run status line
The run page's one-line status bar: `src/shared/run-line.mjs` is its model, `ui/public/run-line.mjs` paints it, on every
frame and writing nothing when nothing changed. One stop per workflow step, a bubble on the step the run is on, the
steps that sent work back waiting under the line, the way back, and the task cells of a step that fans out. It sits in
the run card's Progress card, under its headline and numerals (`.rov-line`, `.rov-lead`'s child after `.rov-head`), on
two hosts with one painter: the live and the saved run page. It shows at every level.
A run whose line has no steps (a v1 manifest, an Auto run still choosing its workflow) shows the old stage bar under
it instead (`.rov-lead > .rov-oldbar`, `paintProgressBar`), with its "Run progress" focus stop on the live page, and
the header's state line keeps the step it said (with the reason off the Overview, as for every run); the Progress card's
headline is then the page model's word. A line with steps hides that bar, and nothing in it takes the focus. The home
tile keeps the four-stage bar; a list row draws no bar at all (see Status ring). The group page has no stage bar: its card draws the line of runs (see Line of runs).
The line is not a control: nothing in it takes focus, and a step's name and state show on hover (`title`). A screen
reader reads the steps as an ordered list, each with its state, and one sentence spoken when the step, the state, the
round or the send-back changes (a finished task is not).

| Part | Class | Means |
|---|---|---|
| Host | `.rov-line` | The host in the Progress card (`.rov-lead`), full card width; the painter owns its `hidden` and its children |
| Line | `.rl` | The bar, a `role="group"` named "Run progress"; `data-tone` is running, asking, paused, failed, stopped, done, review or merged |
| Steps | `.rl-steps` | The steps as a list for screen readers only, each "Name · state"; the bubble's step has `aria-current="step"` |
| Bubble | `.rl-pill` | A step's name pill: `.is-cur` the step the run is on, `.is-park` a step that sent work back and waits under the line |
| Dot | `.rl-dot` | One stop per step on the track: `.is-run` another running step, `.is-held` on the stretch that runs again |
| Task cells | `.rl-cells` | The bubble's tasks, one `.rl-cell` each, merged into one part per state when they do not fit |
| Round | `.rl-rc` | The bubble's round from round 2, "· last" on the last round its loop allows |
| Send-back | `.rl-arrow` | The way back from the step that sent the work to the bubble's step, `.is-on` while it shows |
| Sentence | `.rl-say` | The one sentence for screen readers (`role="status"`) |
| Footer | `.rl-foot` | Under a bar too tight for names: the step before the bubble and the next one, or the others running |
### Run page cards
The run page's Overview is one column of cards (`ui/public/runs/run-overview.css`, run page restyle plan 2): Progress,
Now or Result beside Where the work is, the Details strip, then the blocks the canvas does not draw. Progress leads, on
both run pages (`section.rov-card.rov-lead`): the headline and its sub (the run status
line's words, `paintRovHeadline`), Time and Cost as large numerals and Changes once the run is done
(`dl.rov-nums`, `paintRovNums`; a cost note joins the Cost label), then the
run status line in `.rov-line`. The run pages draw no stat tiles. Then, side by side (one column in a card under
760px), Now or Result beside Where the work is (`div.rov-pair`; with one hidden the other takes the row, an empty pair
takes no room). Now (`section.rov-card.rov-now`, `paintRovNow`) says what runs: one step names its step, model and
time once in its step line; several tasks or steps each get a row (`button.row-btn.rov-row`, into the Workflow tab),
each with its step's time, which the page's one ticker moves; the role reviews follow. A parked run reads "Paused
here", a failed or stopped one "Where it stopped"; with nothing running it says what happens ("Setting up the
worktree", "Between steps"). Once the run finished its work Result takes its place (`section.rov-card.rov-result`,
`paintRovResult`): the review's verdict as its first row, with the product's chip, then the tasks done, the files
changed (+added −removed, into the Diff tab; a Folder run's copy, into Changes) and the artifacts (Advanced; Simple on
a run without a project); a row whose data has not landed is left out, and a card with no row hides. Where the work
is (`section.rov-card.rov-where`) holds the route (see Route), the branch's own buttons and the Local copy group, and
hides with nothing to show (a failed run with no route: its Report is the header's). The Details strip follows (`dl.rd-kv.rov-strip`, "Details"): Group
(Advanced: "None" and Add), Sandbox (where the agents run; a Local run has no cell), Rerun and, on a saved
git run, Worktree (Expert: Released, Retained or Checked out, then its note or its path's copy button), each cell its
label over its value and its one control at the right. Then the blocks the canvas does not draw, each in the card
shell: the findings (titled "Findings"), the Perspective checklists and
the skills (Advanced). The card's last block is the Live workflow card (`section.rov-card.rwf`, `paintWorkflowCard`):
its head is one centred row that wraps, the title ("Live workflow", "Workflow" once the run ended) and its status on
one baseline ("Implement is running · step 2 of 5", "Failed at Plan · step 2 of 5", "Finished · all 5 steps done"),
then the head's link and the product's switch; under 760px of the run screen the title and the status stack beside the
switch. The switch is one stored choice for every run; until it is used, the card is open while the run works, asks or
failed, and closed while it is paused or finished, and a closed card is its head alone. Open, it shows the whole graph in
the product's 300px graph well (fitted down to 0.3×, then scrolling sideways), or, under 760px of the run screen while
the run goes, the running step alone in a 260px well with no border or fill, its dotted ground fading toward the edges,
and "After … · next …" under it. One link per view: "Open the workflow ›" in the head of the whole view, "Whole
pipeline ›" under the step view; both open the Workflow tab. A run's Memory
changes are its Memory tab (`div.rov-card.rmem`, "Memory changes", one row per note per execution: the path, its state,
the agent; a Row button that opens the note, or a plain row when it opens nothing; two columns from 872px of content),
and nothing sits under the card. One card shell
dresses them all, for the run page only: `.rov-card` is `--panel` with a 1px `--line` border, the 12px corner
(`--r-lg`) and `--pad-card`; `.rov-card-head` is a baseline row, the title left and a quiet 12px `--ink-2` note right;
`.rov-title` is `--fs-section` / 600 / -0.01em. The headline is `--fs-display` and its sub `--fs-section`, at every width, the
numerals `--fs-display` (`--fs-stat` narrow), and every other canvas size snaps to the nearest step. The Details
strip (`dl.rd-kv.rov-strip`) has the same corner; its ground is `--panel` and each cell draws its own hairlines, a
1px `--line` outline over the 1px gaps, so a part-filled last row shows the ground, not a grey block. A block the
canvas does not draw (`.rov-extra`) keeps its heading and content and loses its own box, so no box is bordered inside
a card but one: the Live workflow card's whole graph keeps its bordered well and its cards, as the Main artboard draws
(the button audit's `nested-border` rule counts `.rov-card` as a card). The product's
controls stay as they are: the 32px button, the split, the switch, the status dot, the Row button and the `--ink`
focus ring. The old hooks (`.rd-sheet`, `.rd-kv`, `.rd-route`) keep their names; their run-page look is `.rov`-scoped,
so the group page does not change.
The Progress card ends with the row that needs you (`div.rov-need`, `paintRovNeed`; run-needs.mjs `runNeed` picks the
one case, most urgent first, and the page fills its input): a 16px icon (the status dot for a question, a failure or
work under way), one line of words (`role="status"`, a quote cut to one line), "+N more" when a case has more, then
its controls: plain buttons, links with a chevron, a Watch switch and at most one primary (the waiting question's card
keeps the page's one primary, so the row's Answer is plain). Details opens a list under the row; Ask for changes opens
the one-line field there. Every banner and notice of the run page is a case of this row: cost and team-cap pauses,
error pauses, the network wait, the sandbox review, the usage limit, kept work, Away mode's answers, the warnings and
the files outside the checkout. A row with nothing to say is hidden. It shows at every level; a single action may
carry `data-min-level`.
### Tags (checked)
Tags are one thing on the surface: a key with a value (`client:acme`) or a free tag (`hotfix`). One `tag` icon (`ICONS.tag`
in `ui/public/icons.mjs`, the same glyph as Settings › Tags and the top search's tag rows). The parts live in
`ui/public/tag-line.mjs`, `ui/public/tag-picker.mjs` and `src/shared/tag-groups.mjs`; the tests are `test/ui-tag-line.test.mjs`
and `test/ui-tag-picker.test.mjs`.

- **The tag line** sits directly under the run's state line on both run pages. With nothing on it,
  the quiet button reads "Add tags". With tags the button is the icon alone ("Edit tags"), followed by the key-cap chips (Settings
  keys first, then the others A–Z), a dashed slot for each mandatory key the run lacks, a divider and the free tags. The line
  never shows a ×; removing happens in the picker. It wraps, and a long value is cut with an ellipsis while its `title` holds all of it.
- **The key-cap chip** is a label chip whose key sits in a cap (`--ink-2`, the key's dot colour from `labelHue`) and whose value
  is in ink. A grandfathered bare key shows the cap alone.
- **The picker** is one level only: a key and its values. Each key has a head (chevron, dot, key, "required", the run's value
  while closed) and rows of radios, because a key holds one value. Free tags are checkboxes under a divider. A change applies at
  once; a refused one puts the row back and the page says why. Arrows move, Right opens, Left closes, Space or Enter chooses, Esc closes.
- **The filter** (View › Tags on the Runs list) has the same groups with ticks, no search and no counts. A key tick means any value.

| Part | Class | Means |
|---|---|---|
| Tag line | `.tag-line` | The row under the state line; wraps. |
| Tag line button | `.tag-line-btn` | The quiet icon button that opens the picker; kept across repaints. |
| Divider | `.tag-line-sep` | Separates tags with a key from free tags. |
| Key-cap chip | `.tag-kv` | A label chip with the key in a cap. |
| Key cap | `.tag-kv-cap` | The dot and the key. |
| Key name | `.tag-kv-key` | The key, in `--ink-2`. |
| Picker | `.tag-picker` | The popover, 280px (full width under 480px). |
| Filter | `.tag-filter` | The picker with ticks, for the Runs list. |
| Key head | `.tg-head` | A key's row: chevron, dot, key. |
| Chevron | `.tg-chev` | Open or closed. |
| Current value | `.tg-current` | The run's value, shown while the group is closed. |
| Values | `.tg-values` | The rows under an open head. |
| Value row | `.tg-val` | One radio (picker) or tick (filter). |
| Divider | `.tg-sep` | Between keys and free tags. |
| Note | `.tg-note` | A status line: unknown key, value not on the list. |
| Near match | `.tg-near` | "Did you mean client?" |

### Workflow canvas: session tray
One session (2–4 consecutive agent steps run together) is drawn as a tray behind its member cards, in the
`.gv-sessions` layer (z 0, before the wire SVG, so wires and the glass cards stay on top). Anatomy: the tray
(`.gv-sess`, `var(--r-md)` corners, `--sess-fill`, a 1px `--sess-line` border, 12px padding past the outermost box), its
24px header strip (`.gv-sess-head`, `--sess-head`, 11px / 500 `--ink-2` text: the session's name, the engine and
"N sub-agents", or "<Engine>: separate sessions"), and the member chip in each member's label row (`.nsess`, slate:
`--slate-bg` / `--slate-ink`, `var(--r-xs)`, glyph plus "sub-agent"; only the glyph beside run totals). Use it for a
session only, never for any other grouping. The tray has no hue: violet is Labs, amber loops and needs-you, blue md
wires and info, green and red status. Selected is the `.node.sel` ring (`0 0 0 1.5px var(--ink)`); an error is a
`--red` border with `--red-ink-strong` header text; a session that runs as separate sessions (the Labs flag off, or the engine
has no sub-agents yet) and a lone member are dashed. On run hosts the header's status dot is peach only while
working (it pulses; reduced motion stops it), amber paused, green done, red error, stopped or interrupted. The edit
host's strip is a button (click, Enter or Space selects; drag moves every member; an issue's pip sits first in it);
static hosts and the chat proposal well keep the strip so routes match, but show only the dot and no chip. Trays are
placed in model px from `sessionRects` (`src/shared/graph/sessions.mjs`), never measured, and the strip is an
obstacle the lanes router clears.
### Menu (checked)
One menu skin. The box is `.menu`: 4px padding, `--panel`, 1px `--line`, `--r-md` (8px), `--shadow-menu`, 13px. A row is
`.menu-item`: at least 30px, `--r-sm` (6px), `--hover` on hover and keyboard focus; `.menu-sep` and `.menu-h` (12px /
600 `--ink-2`) divide and head. A disabled row is `--ink-3` with no hover; a destructive row is `.menu-item.is-danger`
(red ink, `--red-bg` on hover) and nothing else in a menu is red or amber. `openMenu({ doc, anchor, items, align, side,
label, host, className })` (`ui/public/workflows/menu.mjs`) emits it, and its items take `danger`. With `host` the menu
is appended inside it (a `.btn-split.mini`) and placed by its CSS; a `{ switch: true }` item is a `menuitemcheckbox`
switch row (help line, `.switch`) whose toggle keeps the menu open. A radio row (`menuitemradio`) is one grid: a 12px ✓
slot first (painted only when picked), the label, then the count or kind chip at the right edge in tabular figures, so
every label starts and every number ends at one x; a count of 0 is `--ink-3`. A radio row with an `icon` (the run
page's "More" menu) has the 16px icon between the ✓ slot and the label. A `{ segmented: true, label, options,
value, onSelect }` item is a `.menu-h` head over one full-width `.seg` (role group of `menuitemradio`): ←/→ move inside
it, ↑/↓ move on, and a pick keeps the menu open. The View menus (Runs, Chats; `viewMenuItems`, 256px) use it for Sort by
and Group by. The run page's View PR ▾ is built with it. The sidebar flyouts (`.nav-fly`), the
composer pickers (`.ask-pop`) and the split-button menus (`.btn-split-menu`) keep their
own builders and positions and add `.menu` / `.menu-item`; they carry no box or row skin of their own. No hand-built
dropdowns. A choice inside a sentence is a
`btn btn-sm btn-quiet` holding its words and a 12px ▾, with `aria-haspopup="menu"`, that opens its menu with `toggleMenu`. An item that has a key shows it as its `hint` (the 11px `--ink-2` count slot): the Runs row ⋯ reads `S`, `E`, `⌫`. The model picker's columns (below) build their rows the same way; their provider rows carry a State word, the one amber dot a menu holds.
The Requirements pages build their header and file menus as `.menu.hd-menu` and place them through their own
`.req-menu` wrapper (the open list floats under its trigger, right-aligned); their danger row (Remove) takes
`--red-ink-strong`, which keeps AA on `--panel` and on the `--red-bg` hover.
### Row button
`.row-btn`: a whole divided-list row that a person opens (a Library folder, a Memory row, a keyed project row): full
width, `--hover` fill and `--r-sm` corner on hover, an inset ring on keyboard focus. Each list keeps its own grid and
padding. A chevron inside a row is a `.btn-icon` quiet button, not a row. `.row-btn-card` is for a row that is a card's whole
face (the Schedules page): 68px, 12px 18px, the 12px card corner.
### Cards versus divided rows
Prefer divided rows (`.drows` / `.drow`): rows split by one `--line`, no box per item. A card (`.card`, 8px corner,
24px padding) frames one thing you act on; never a card inside a card (checked). A page list may sit on one card
that holds its `.drows` (`.card.drows`: Marketplace, Providers, Project settings): the card frames the list, the rows
keep their divider, and an empty list draws no card. Each Settings section is one such card (`.card.settings-card`,
760px, centred), and so are the Guardrails and Memory lists. `.drow-wide` puts a wide control
(a textarea, a table, a path row) under its label at full width; `.drow-stack` holds rich block content (a schedule,
a preset, a guardrail) with the same divider and padding.
### Chat cards
In the Chat conversation every card (a run's line, files, applied change, command, run proposal, workflow, stubs) sits
on the text column: `.ask-transcript-col` caps it at `--chat-text-max` (760px) and no card kind sets its own width,
except the raised chat cards, which stop at 560px (› Raised chat cards). No part of
a chat card leaves the text column (checked): a graph well (`.gv-well`: the workflow card's and the Auto card's
graph) is exactly as wide as its card and lines up with the card's other content; it is 1px `--line`, a 6px
corner and the canvas fill, and its host fits the graph into it (≤ 1×, down to 0.3×; only a wider graph pans, and it opens at its start edge
with the first node in view, never centred with both ends cut). The well is as tall as the graph at that zoom (220–480px),
set once, so it never jumps on a resize and a shrunk graph never sits in an empty box. A run in the conversation draws
no graph and no large card: it is one line (› Raised chat cards), and its card sits beside the chat (› Chat widgets).
The transcript reserves its
scrollbar gutter on both edges (`scrollbar-gutter:stable both-edges`), so the column, the composer and Jump to latest
share one centre. The dock is opaque from its top edge down after a 32px fade band (`--chat-dock-fade`); it stops at the transcript's
scrollbar gutter (`--chat-scrollbar-w`), so the scrollbar stays visible and draggable to its end. This transcript alone
draws its own scrollbar: a 14px gutter and a thumb never shorter than 48px (`--chat-thumb-min`), 6px wide at rest and
10px on hover while the gutter stays put (Firefox keeps its own bar in the token colours); every other scroller stays
native. The transcript never scrolls sideways: long words wrap, and a wide table or code block scrolls in its own box.
Jump to latest sits in that band, right above the dock, and the transcript's bottom clearance includes it, so nothing reads under
the composer. A row rises in (`data-ask-enter`) only the first time the page shows it, in any chat; the card inside it
never rises on its own. No part of a chat card is a pill; inner corners stay at or under the card's 8px (a raised
card's 12px corner is its own; its parts stay at 4–6px or round).
### Raised chat cards
A raised chat card (`.rpc-card`, `ui/public/chat/run-proposal-card.css`) is the one chat card that reads as a card of
its own: `--panel`, a 1px `--line` hairline, the 12px corner (`--r-lg`), the soft resting shadow `--shadow-raised`
(its only use) and 560px at most, on the column's left edge. Inside, 16px padding, Worca's font and colours, the 28px
small buttons and the one 18px chip; no part is a pill and every inner corner is 4–6px or round (the step dots). The
lines: the title (`--fs-section`, 600, one line); the brief clamped to two lines with More, or a tracker issue's chip and
title; the meta line (`--fs-meta`, `--ink-2`): the target, a `·`, up to eight step dots and the workflow; the branches
(`--mono`, two 20px rows beside one 14px drawing with one filled 4px dot per row, at the row's middle, and no other dot:
the source's dot is on the spine; the second row's is on a line of its own that leaves the spine when the work goes to
another branch, and back on the spine, with the work's line leaving and merging back, when the run commits onto its
source): the source, a button with a small arrow where it can be changed (or Pick a branch), then the feature branch,
whose head gives way first and whose tail stays; one extra line (a refusal, what to pick, a warning or the note: `--amber-ink-strong` or `--ink-2`, an icon
before it); then the actions row: Advanced, the chips of what differs from the defaults, and Decline and Start (or
Schedule) on the right. Starting, Start keeps its width and fills left to right in `--on-ink-wash` (1.4s, held full under
reduced motion) while every other control greys. Used by the run proposal card (`ui/public/chat/run-proposal-card.mjs`).
A run in the conversation is its anchor (`ui/public/chat/run-line-row.mjs`): one line left at the place where the
person asked to start a run, or to track one, drawn the same way for a started proposal, a run the chat tracks and a
run sequence: `p.rpc-line.rpc-anchor[data-line="started"]` in the proposal card, or alone in `.rpc-card.rpc-run-line`
for a run with no proposal. Its card is flat (`.rpc-card:has(> .rpc-anchor)`: the hairline, the 12px corner, no
shadow). One row, at least 40px: the shared status dot, a word that never changes (`--ink-2`: Started run, Tracking
run; Started runs for a sequence), the run's whole name (500; it wraps and is never cut), then how the run ended or
what it waits for (`.rpc-line-end`, `--fs-meta`, 500: Needs you in `--amber-ink-strong`, Finished in `--green-ink`,
Failed in `--red-ink`, Paused and Stopped in `--ink-2`; nothing while the run works), then two link buttons: Stop
(`.rpc-line-stop`, only when the run can be stopped from here, and only while the pointer or the focus is on the
anchor) and View run (`.rpc-line-act`; a sequence's View runs is a link to its group). Only the dot is live: it
breathes while the run works, stands still when it needs the person and is a green check once the run is finished;
it is a plain dot (the end word names the state, so no "?" or "!"). The anchor says no step, no task count and no
time: the run's card beside the chat has them. It sets `data-state`, `data-text` and `data-pr-unknown` for the moment
track, and `data-run` / `data-live-run` / `data-sequence` for the agents line's jump; lit by that jump
(`.rpc-card[data-lit]`), its line is `--ink` with a 3px ring for a moment.
### The agents line
The agents that work now are the last thing in the chat (`ui/public/chat/agents-line.mjs`, painted by the widget
column into `div.chat-agents-host` on top of the message box): one line for every run the chat follows, as wide as the
conversation, in view while the conversation scrolls, on every width and with the widgets closed. It is gone while
nobody works. Resting, a 28px button under a hairline (`--line`): a 6px `--amber` dot that breathes (opacity 1 to .4,
1.8s), the count in `--fs-meta` `--ink-2` swept by a `--group-line` band (2.4s; "2 agents working"), the runs when
there are several ("· 2 runs") and a 12px arrow that turns when it is open. Opened, a console (`--mono`, 12px on
16px, at most 260px tall, then it scrolls): per run its name (600, a button: the conversation goes to that run's
anchor), then its agents, then the helpers of each agent, the tree drawn with box characters in `--group-line`; an
agent's name is 600, its task `--ink-2`, and under each one an arrow and what it does now, its newest tool line as
written, swept like the count. While an agent waits for the person the line stands still and says so first ("1
agent waits for you · 1 working", `--amber-ink-strong`, 600), as that agent's console line does. No icon, no time,
no box, and never a live region. Under reduced motion nothing moves.
### Chat moments
The Chat page's conversation has a moment track (`ui/public/chat/moments.mjs`, `ui/public/chat/chat-moments.css`): a
stack of ticks at the left edge of the conversation, one tick per message the person sent, that shows where each
message is and jumps to it. A moment is one turn: a sent message and everything up to the next one (the reply, the
cards, the event turn a card button starts and its reply). Moments are read from the chat's saved rows and nothing new
is stored, so an old chat has them and a reload shows the same ones.
The track is `.chat-moments`, a `role="group"` named "Chat moments" and a child of `.chat-convo`: 10px from its left
edge, from the transcript's top to the dock's top. It stays put while the transcript scrolls, and a wheel over it
scrolls the transcript. `.chat-moments-view` clips `.chat-moments-stack`, which holds one `button.chat-moment` per
moment. Ticks are 12px apart whatever the distance between the messages, never placed by offset, and shown at rest;
the stack is centred in the track's height. A stack taller than the track shifts (a transform) so the current tick
sits in the middle, never pulling an end away from its edge, and the view fades 52px at each end that has more ticks
beyond it (`data-more`: `above`, `below` or both). The shift follows the scroll, and the focus when an arrow key moves
it; it holds still while the pointer is over the track.
A tick is a 40×12px hit box holding a 2px bar. The bar is 12px wide at rest, 22px for the current moment, 30px under
the pointer or with focus, 22px one tick away from that and 16px two away (`data-near`: `0`, `1`, `2`); the current one
is never under 22px. The width changes over .12s, with no transition under reduced motion. Its colour:

| Tick | Token |
|---|---|
| Waiting for you (`data-tone="wait"`) | `--amber` |
| Failed (`data-tone="fail"`) | `--red` |
| Current, or pointed at | `--ink` |
| At rest | `--ink-3` |

Amber and red win over the other two. Colour is never the only signal: a tick's name is the message on one line, then
", Waiting for you" or ", Failed" when it is amber or red. The current moment (`aria-current="true"`) is the last one
whose message top is at or above a line 80px under the top of the view, and the last moment at the end of the chat.
After a jump the jumped moment stays current for 900ms, and past that while the view still closes in on it (3s at
most), so a smooth scroll does not walk the dark tick through every moment on the way. A focused tick wears the
app's focus ring, inset (`outline-offset:-2px`): the view clips at the tick's own edges.
Hover or focus shows one card beside the tick: the `.pp-pop` chrome (`.chat-moment-card`, `role="tooltip"`, no pointer
events), 320px wide, 46px right of the track's left edge, centred on its tick and kept 8px inside the window,
`display:none` at rest. It is a child of `.chat-moments`, not of the view or the stack: `.pp-pop` is `position:fixed`,
and a clipped or transformed parent would place and cut it. It holds the heading (`.chat-moment-title`: the message on
one line, 13px / 600), the description (`.chat-moment-desc`: 12px `--ink-2`, clamped to three lines) and one status
line (`.chat-moment-status`: the shared status dot and 12px `--ink-2` text). A message with no words of its own is
headed by its first file's name, else by the first line of its quote, else by "Message". The description is the
first reply's text as plain text; "Working…" while the turn runs, the error line when the reply failed and "Stopped."
when it was stopped. The status line is drawn only for a turn with a card that asks for something or stands for work:
the first waiting card ("Waiting for you"), else the first failure ("Failed"), else the last card. Message and reply
text reach the card as text, never as markup, and the card's text is built when it opens, not on every repaint. The
card closes when the pointer leaves the track or focus leaves it, and Escape closes it before anything else.
A jump (a click, Enter, `[` or `]`) lands the message 24px under the top of the view (smooth; at once under reduced
motion), moves focus to its bubble and rings it (`.chat-moment-hit`, a 2px `--ink-3` ring that fades and is gone after
1.4s, one at a time; under reduced motion it does not fade). A message with no bubble takes the focus and the ring on
its row. It also unpins the reader from the bottom, so a stream does not pull them back, and Jump to latest shows;
a message that can only land at the bottom (the last screenful, a chat that fits the view) leaves the reader pinned. `[`
and `]` jump to the previous and next moment outside text fields; the track is one tab stop (the current tick, or the
focused one), and the up and down arrows move between its ticks.
The track is hidden with fewer than 2 moments, in a window 760px wide or less, when the text column starts less than
52px from the conversation's left edge (the track's 10px inset, the 30px tick and a 12px gap), and when it would be
under 48px tall. A hidden track does not answer `[` and `]`. The side column, a design's chat and the Workflows chat
have none.
A new card type goes into `MOMENT_CARD_TYPES` or `NOT_MOMENT_CARD_TYPES` (`moments.mjs`); a test fails until it does.
### Chat widgets
A chat's widgets are square cards beside the conversation (`ui/public/chat/widgets-column.mjs`, `ui/public/chat/widget-card.mjs`,
`ui/public/chat/chat-widgets.css`), on for every chat. The column is `aside.chat-widgets` (named
"Widgets"), a child of `.chat-page` after `.chat-convo`. It is `display:none` until the page
carries `data-widgets="column"`. It then takes 320px beside the conversation (`WIDGETS_COLUMN_W`,
`chat/widgets-layout.mjs`; a test pins the CSS to it): its own 306px and, at its right, the 14px of the conversation's
scrollbar. Its ground is the conversation's own (`--panel`: no tray of another colour behind the cards, the owner's
call, 2026-12-09), so a card is `--panel` too and a 1px `--line-2` line draws its shape;
it scrolls on its own and starts under the chat head's 52px row: 12px above the first group,
24px below the last and 32px between two groups: two runs, a run and a loose card, or two loose cards (a loose card is a
group of one; the column's gap: space sets one group apart, and it holds a card's shadow), with a 1px `--line-2`
hairline in its middle. The hairline is the `::before` of each shown item that has a shown item before it
(`.chat-widgets > :not([hidden]) ~ :not([hidden])`, which positions the item): 16px under the item above and 15px over
its own, as wide as the cards (9px in at the column's sides; a loose card's runs from its outer edge to its outer edge).
It never appears above the first shown item or below the last, and it is decoration only: no DOM, no focus stop,
`pointer-events: none`. This is variant B, "Tight cards, loose groups", the owner's design (2026-12-11). A loose card sits 9px in (`margin: 0 9px`), so it is
288px wide, as a run's own card and every card docked under it are (below). The run groups come first, then the loose cards in their stored order;
the browser never sorts them.
Beside the column the chat head runs on over it, to the page's right edge, and the conversation's scrollbar sits at
that edge, right of the widgets. The conversation keeps its own box: its head and its scrollport reach 320px past it
(`margin-right: -320px`), and the scrollport pads the same 320px back, so the text column, the composer and Jump to
latest stay centred on the conversation. The column is `position: relative` with no z-index: it lies over the
scrollport's empty right part and takes the pointer there, and the conversation's popovers still open above it.
Run groups (chat flow C11, `ui/public/chat/chat-run-cards.css`): every run the chat follows (a run it started, a run it
tracks, each run of a run sequence it started; `GET /api/ask/threads/:id/follows`, going first, then the three newest
that ended) is `div.chat-run-group[role=group]`, named by the run's title: no outline, no fill, no shadow and no head
of its own (the dotted outline left, 2026-12-07; the title above the card left with the square cards, 2026-12-09: the
run's name is the card's top row; no project line, since a chat works in one project). It is its cards, 9px in at the
sides and 6px apart, every one 288px wide, with nothing drawn between them (variant B, 2026-12-11: the tie that linked
them, board 2's "A · Tie", left). The card's shadow reaches about 19px under it, so inside a run most of it runs under
the next card, which is positioned and later in the tree and paints over it; the next card's halo reaches 6px up, to
the edge of the card above and no further. A group is always
one run: a run sequence is never a group, each of its runs is one. A group has no ×: it
leaves when the run leaves the follows. Inside: the run's card first, then each widget about that run (its `about`, or
the one run all its rows are bound to; a widget about a whole run sequence is about several runs and stays loose), each
keeping its own fold and ×. A press on the run card's top row folds the group. A run that ended folds its own card by itself, and the cards docked
under it stay shown. A fold of the person's (`groupFold`, stored with the widgets, `POST …/widgets/groups/:key`; it wins
over the run's end) also hides the docked cards, never one with a button ready to press; the fold's name then says
"and its N cards", and the folded row shows "+N" for them. A run that is archived or deleted leaves the column.
The run's card (`section.chat-run-card`, named by the run's title; `ui/public/chat/run-card-view.mjs`) is a widget card:
`--panel`, a 1px `--line-2` line, the 28px corner, the cards' soft shadow (`--shadow-widget`), 16px 18px from its line to
its content, as tall as what it holds. Its top row is the run's name (an `h3` holding `button.chat-run-fold`, 13px / 500
`--ink-2` on an 18px line, two lines at most, its whole text its title, a 14px chevron at its right end; "Fold {title}" /
"Unfold {title}", `aria-expanded`) and the clock at the right (12px, tabular numbers: `m:ss` under an hour, then
`1h 12m`; a finished run `31m 02s`). Then the state on one line (`p.chat-run-state`, 6px under the name): the word
(`span.chat-run-word`, `--fs-page` 22px / 600; `--ink`, `--cwg-accent-ink` while it asks) and, on its baseline, its quiet
detail (`span.chat-run-sub`, 13px `--ink-2`, one line that gives way; where it does not fit beside the word it wraps whole
to the line under it). The words are the run's (`stateWords`): a headline that starts with the state's short word and
goes on with "into", "at" or "with" is split there ("Merged" · "into main", "Failed" · "at Review"), and the rest joins
the detail; while the card shows an ask the word is the short "Needs you" (the ask block under it says what is asked).
Then the facts (`p.chat-run-change`, one 12px tabular line, `role="img"`): the pull request's ref, then the size of the
change ("PR #1913 · 14 files · +684 −20"; the ref leaves the detail). Then what the run waits on, as a block (a 20px
round mark: `?` on the accent, `!` on `--ink`, the clock or the pause icon in a `--line-2` ring; a 13px / 600 title and
a 12px line, two lines each at most), 12px under the facts. Under it the run page's own status line (`paintRunLine`,
given the card's content width, narrow; 10px under the block above while live, 12px once it ended) in the cards'
colours: the bubble on the step at work is a 24px `--cwg-accent` pill with the step's name alone (11px / 700 in
`--cwg-on-accent`; no avatar and no task cells, the detail counts the tasks; the round chip stays), with no halo; the
knob wears a 3px ring of the card; the line's ink never turns green or violet; a bubble that stands still (paused,
failed, stopped) and a parked step are `--cwg-fill`; the footer says the next step alone in 11px `--cwg-ink-3`, and a
finished line has none. Then the checks as 30px cells with the 8px corner (`.chat-cells`, `.chat-cell[data-state]`:
done `--ink`, work `--cwg-accent` and breathing, wait `--cwg-mid`, failed a 2px `--ink` outline) with what the run waits
on under them in 11px (`.chat-run-strip-note`). At the card's foot (`.chat-run-foot`, 8px under the block above): who
works (at most two rows: an 8px breathing `--cwg-accent` dot, the step's name in `--ink` / 600 and what it does in
`--ink-2`, one 12px line; an idle row at 60% with a still grey dot), "+N more agents · N tasks wait" (11px
`--cwg-ink-3`), the run's file (a quiet list row, `.row-btn.chat-run-file`, named "Open {name}": no fill at rest, the row
button's hover reaching 8px past the text; a 15px file glyph in a 20px slot, the name on one line that gives way in its
middle, its head cut and its last part whole, "10-12-26-tracker-runs-chat-outside" + "-review.md", "+N" and a chevron;
the newest document the run wrote, else its newest file, never what the run was started with (its prompt, a
workspace's description, its plan, the files handed to it) nor Worca's own records of it; no file row when another
card of the group opens the run's files) and its one action as a 40px pill (13px / 600, `.btn.btn-pill` with the tone), as a widget's buttons are
(`.chat-run-acts`, 6px under the block above, 8px under the file row): Answer (the accent, its arrow after the label),
Resume (the accent), Open (`--cwg-fill`; `--ink` on a failed run), View PR (a link that opens the pull request in a new
tab, with the external glyph), and Create PR and Fix conflicts (the accent, Advanced) beside an Open that shows at
every level. A part with nothing to show is `hidden`. Folded, and while the run's facts have not come, the card is a
50px pill (`--r-pill`, 16px in at the right, 14px at the left): the state's 20px mark (the check once the run ended
well), the name in `--ink` / 600 on one line, the open card's word, short (Done, Ready, Needs you, Failed; 12px;
`span.chat-run-short`), "+N" for the cards a fold of the person's hides (`span.chat-run-hides`, 400) and the chevron
turned right; the whole row is the fold button. The button's name stands in for its content, so it is described by
the short word (`aria-describedby`): a screen reader says the state of a folded card.
The column shows while the conversation keeps 480px (`WIDGETS_MIN_CONVO`): the page's width, less the Chats list's
push width, less 320, must be 480 or more; a run group counts as a card. The measure is always the page
(a `ResizeObserver` on `.chat-page` and `.chat-history`), never `.chat-convo`, whose width follows the decision; one
pure function decides (`widgetsMode`). In a window 760px wide or less and in the side column the cards never show
beside the conversation.
A card (`section.chat-widget`, named by its title) is a square tile, a look of its own beside the house's (redesign
2026-12-09, after the owner's reference of phone widget cards; tighter 2026-12-11): `--panel` with a 1px `--line-2` line
(the column is `--panel` too), the one large corner (`--r-widget`, 28px), 14px 18px from its line to its content
(folded or not, docked or loose), and as tall as what it holds: no card has a height floor, and the column never
measures a card. It casts one soft shadow, `--shadow-widget` (the owner's call, 2026-12-10; on `.chat-widget` and
`.chat-run-card` by exact selector and nowhere else): a light halo around the card and a deeper layer under it. Each
layer ends 9px from the card's sides, where the column clips, and about 19px under the card; the 32px between two
groups and the 24px under the last hold it, and inside a run (6px) the next card covers it. A folded card casts the same one. One
accent, orange, means now (`--cwg-accent`: a working mark, a segment at
work, the main button); done is grey, failed is ink, and no card uses green, amber or red: the words say the state.
It has no title above it. Its head is an `h3`
holding one button (`.chat-widget-fold`): the title at 13px / 500 in `--ink-2` on a 20px line, two lines at most, its
sub-line at the right, and a 14px chevron (down while open, turned right while folded); a click folds the card
(`aria-expanded`, `data-folded`, the segments and the rows `hidden`). Beside it the
quiet × (`.chat-widget-hide`, "Hide {title}") hides the card, with Undo in a toast; it shows on hover and on focus, and
always on a touch screen. A card Worca draws itself (`hideable: false`: a planning run's Plans card) has no ×;
it leaves with its group. The count is the head's sub-line (12px / 500 `--ink-2`, tabular; from the view's `hero`,
`rowsHero` in `src/shared/chat-widgets/view.mjs`): when two or more of its rows carry a mark, how many are done of how
many ("2 of 5"); when every row opens a file (a run's, or one attached to the chat) and none is marked, "6 files"; else
the view's own sub-line (a count such as "Step 2 of 3"). It says the same thing open and folded. Under the head, 8px
down, one 4px segment per marked row, 4px apart (`.chat-widget-segs`, `.chat-widget-seg`: done `--ink`, at work
`--cwg-accent` and breathing, failed `--cwg-mid`, the rest `--line-2`; no segments past 24 rows, none on a folded card).
The count is over all the rows, the ones behind "+N more" too. Rows are a 20px mark, the text (13px / 500 on an 18px
line, two lines at most) and the end text (12px / 500 `--cwg-ink-3`), 28px high. The row at work is 600; a row that waits
or has not started is `--cwg-ink-3`. A row that opens something is a `.row-btn` named "Open {text}", with a 14px
chevron, its hover reaching 8px past the card's text on each side; a file's name is one line that gives way in its
middle, as the run card's file row does. A child row (an item of a step) is 28px high, 12px, indented 30px, its mark
18px. More than 12 rows show 11 and a "+N more" row. The mark is the shared status dot in the cards' look (the same on
a folded run card and on the chip): a 20px `--line-2` disc with the check in `--ink` for done, a 9px breathing
`--cwg-accent` dot for working, the `--cwg-accent` disc with "?" for needs you, a 2px `--line-2` ring for waiting, a 2px
dashed `--cwg-mid` ring for not started, an `--ink` disc with "!" for failed. An unmarked row that opens a file shows a
15px file glyph in the mark's place; a row with neither has no mark box. A Plans card's row whose plan has a file is such a
button ("Open {plan}"), opening the plan in the file viewer, and keeps its status dot, not the file glyph; while the
plan is being written the row is no button. A mark with no word after it is named (Done,
Working, Needs you, Waiting, Failed). A new card rises
in once per chat and page, as a new chat row does (`wr-rise`, 10px, .2s), and not under reduced motion. Every text is
drawn as text. Folded, a card is its head alone (the title in `--ink` / 600, in the card's own padding) and its buttons.
A written row may draw one piece (chat flow C20, `ui/public/chat/widget-pieces.mjs`, `.chat-widget-row[data-piece]`),
and the piece is then the card's figure, so a card with a piece has no count of its own:
its box (`.chat-widget-piece`) is the row's first part, right above the row's own line (mark, label, end). Cells are the count of the done ones in the figure's type
(`.chat-piece-figure`, hidden from a screen reader: the cells carry the name) over the run card's `.chat-cells`, here
36px high with the 8px corner (a `work` cell breathes). The ring is a 168px
inline svg (`role="img"`, named "{done} of {total}"), centred, stroke 9, `--cwg-accent` on `--line-2`, its count inside
it at 600: 32px, then 22px and 18px as it grows. Changes are `+{added}` in `--ink` over `−{removed}` in
`--cwg-accent-ink`, 32px / 600 each on its own line, a 16px bar in two parts of `--ink` and `--cwg-accent` in the same
proportion with pill ends, and "{files} files" under it in 11px `--cwg-ink-3`. The clock is the card's largest type
(`--fs-clock`, 64px / 600, tabular; `--fs-figure` once its words pass five characters, as `1h 12m`), ticking once a
second; `until` stops
at `0:00`.
Keyboard: the groups and cards top to bottom; in a group the run card's top row (its fold button), the card's file and
its actions, then its docked cards; in a card its fold button, its ×, its rows that open, then its buttons. A hide moves
the focus to the next card's fold button, else to its group's run card's, else to the composer.
Buttons (C12): a card's buttons are one row of 40px pills at its foot (`.chat-widget-btns`, 6px apart, 10px under the
rows or a folded card's head, 14px in), drawn while the card is folded too. Each is a library button, `.btn.btn-pill`
(› Button); the card's CSS only places it (flex ratios, `min-width:0`, the waiting stack), and flex alone sets its width
(no `.btn-block`). The view's first button is the main one, `.btn.btn-primary.btn-accent`: it is the accent
(`--cwg-accent`, `--cwg-on-accent`), 600 at 13px, and stands last in the row, at the right, a little wider (flex 1.35);
the second is `.btn.btn-soft` in the raised grey (`--cwg-fill`), at its left. Each keeps its class in every state and
says its state in `data-state`: ready (its own label), waiting ("Waiting for your answer", grey; the two buttons
then stand one over the other in their own order, the main one last, so the tab order is the order on screen), starting ("Starting" and three breathing dots,
`.chat-widget-btn-dots`, on the accent's tint `--cwg-accent-bg` in `--cwg-accent-text`) and scheduled (a clock, then
"Scheduled", grey). A button that
cannot be pressed (held by its card, or its press in flight) is `aria-disabled="true"`, never `disabled`, so the focus
stays on it and it keeps its held look under the pointer (every hover rule of these buttons stands down for
`aria-disabled`); a press in flight adds `aria-busy="true"` and draws the dots after the button's own label. A button
that goes or comes does so at the row's front, so the main button keeps its element and the focus on it. One guard per
chat and button refuses a second press, from the
card or the chip alike. On the chip, the first card's first button is a `.btn.btn-pill` (40px, no `.btn-sm`) at the chip's
right edge, `.btn-primary.btn-accent` (the accent) while ready, the tint while it starts and the raised grey while it is held. One painter draws a button's face on the card and on the chip
(`paintButtonFace`, `ui/public/chat/widget-card.mjs`).
Screen reader (C13): the column says "Shown beside the chat: {title}" the first time a card or a run group shows in a
chat (nothing when it only moves), and
"{label}: waiting for your answer | starting | scheduled | ready" when a button's state changes; nothing else is
announced. A card's tab order is its fold button, its ×, its rows that open, then its buttons.
When the column has no room (`data-widgets="chip"`: a narrow window, a phone, the side column, or a chat the person
closed), the cards fold to the chip: `.chat-widgets-chip` in the composer, right before the queue, capped at the text
column (`--ask-col-max`). It is a group named "Widgets": one 52px pill (`--r-pill`), `--panel` with a 1px `--line-2`
line as a card is, holding one `button.chat-widgets-chip-open` (40px high, no border, a pill of its
own): the first group's or card's 20px mark (the same status dot, in the cards' look), its title at
600 with an ellipsis, and "+N" (`--fs-meta`, `--cwg-ink-3`) for the other groups and cards. Its name is "Show widgets: {title}" or "Show widgets:
{title} and {n} more"; it carries `aria-haspopup="dialog"`, `aria-controls` and `aria-expanded`. A press opens the
sheet: the page takes `data-widgets-sheet="open"`, the column floats over the right side (`min(320px, 88%)`, 16px
padding, `role="dialog"` only while open, `--shadow-sheet`, the page's only widget shadow) over a `--scrim-soft` scrim
(`.chat-widgets-scrim`), the Chats overlay closes, and the focus moves to the first group's fold button, else the first
card's. Escape, a press
on the scrim or the head's button closes it and gives the focus back to the chip; it closes by itself when the column
gets room. One overlay at a time: opening the Chats overlay closes the sheet, and the panel's Escape closes the sheet
before anything else.
In chip mode, while the chat follows a run that has not ended, the live strip (`ui/public/chat/live-strip.mjs`,
`div.chat-live-strip[role=group]`, named "Runs of this chat") sits where the chip is, capped at the text column: one
card in the house look, not a widget card (`--panel`, a 1px `--line-2` border, the 12px corner, no shadow, 4px padding). It holds one
`button.row-btn.chat-live-row` per such run, three at most, then "+N more" (`.chat-live-more`, `--fs-meta`,
`--ink-2`). A row is 40px high, the house touch height: the run's 28px agent avatar (`.chat-run-ava`), its title (600,
one line) over what it does (`--fs-meta`, `--ink-2`: "{word} {sub} · {agent}: {doing}"), the cells (`.chat-cells`) or,
from round 2, an 18px round chip, and the time (tabular figures). It is named "{title}, {word} {sub}, open its card"; a
press opens the sheet and scrolls to that run's group. With loose cards the chip follows the strip; with no run going
the chip shows alone.
The head's live label (`span.chat-head-live`, before the head's meter, so the Widgets button stays between the meter
and the tools) is a 28px outlined label (a 1px `--line-2`
border, the 6px corner, `--fs-meta`) with the status dot, and not a control. Its text, first match: "{n} run(s) need
you" (amber dot), "{n} run(s) starting", "{n} run(s) · {a} agent(s) working" (the peach dot, pulsing:
`.status-dot.is-pulse`). It is `hidden` when no run goes.
The head's button is `button.btn.btn-quiet.btn-icon.chat-head-btn.chat-widgets-toggle` with the 16px `widgets` icon
(four rounded squares, two by two, in `--ink`), named and titled "Widgets", `aria-pressed` while the column or the sheet
shows. The squares are outlines while the widgets are hidden and filled while they show. It stands on its own, before
the head's tool icons, which are one joined group of 32px icons as on the run page's bar (› Run header): Overview,
Terminal, Browser and Files (Design when it shows), each drawing its own edge, neighbours overlapping by 1px so one
`--line` divider shows, only the group's outer corners `--r-sm`. It folds the column to the chip
for this chat (the closed list, `worca-cc.chat.widgets`, `{ v: 1, closed }`, the newest 200, kept in memory where the
browser's storage throws), opens it again, or, where there is no room, opens the sheet. It is `hidden` while the chat
has no widget and follows no run, and in the side column.

### Schedules page (2026-12-12)
The Schedules page (`#schedules`; `ui/public/scheduled-runs/schedules.html`, `ui/public/scheduled-runs/schedules-page.css`)
is drawn from the "Schedules, reimagined" mockup boards, the design of record. Its own rules are `.sx-` classes in their own
part, listed right after `scheduled-runs/scheduled-runs.css`; the old tabbed page's `.sched-tabs`, `.sched-item` and
`.sched-feed` rules are gone (and `.sched-feed` with them from the page cards' padding check: the page's cards follow the
boards' padding).

**The `.sx-` widening.** The boards draw pills (the day and New schedule buttons, the next-start chips) and 12-20px cards.
`test/ui-design-language.test.mjs` allows `--r-lg` on a selector that STARTS with an `.sx-` class (`sxPart`, as the chat widgets'
`wgPart`), so `.card .sx-row` does not pass, and `--r-pill` only on the step number (`.sx-ns-num`). Nothing outside the page may use
them. Every other pill is the library's (› Button, Filter chip, Time pill) and the library selectors are listed there by exact name.

**Snapped to the house.** Controls are 40px (`.btn-lg`, the strips, the calendar cells), not the boards' 44; the switch is
the shared `.switch`; type follows the scale; cards rest flat, and only the calendar pop-over floats
(`--shadow-pop` and a 1px `--line-2` edge, wide only: under 760px it sits in the flow, flat). A picked calendar day is a
selected filter (`--field` fill, 1px ink edge, ink text), not the boards' solid ink: solid ink is the primary button's.
The page adds no `[hidden]` rule (the global one hides its parts) and no colour literal.

| Mockup | Token |
|---|---|
| page `#F1F1EF` | `--bg` (the app's own background) |
| ink `#19191B` | `--ink` |
| white on ink | `--on-ink` |
| white cards | `--panel` |
| `#5C5C63`, `#6B6B72` | `--ink-2` |
| `#D9D9D5`, `#E3E3E0` | `--line-2` |
| `#ECECEA` | `--line` |
| `#CFCFCB`, `#C9C9C5` | `--sess-line` |
| `#B9B9BD` | `--group-line` |
| `#F6F6F4` | `--field` |
| `#E7E7E4` | `--hover` |
| `#3E9A47` | `--green` |
| `#C5483A` | `--red-ink` |
| `#B23F33` | `--red-ink-strong` |
| `#B5751A` | `--peach-ink` |
| `#8E550B` | `--amber-ink-strong` |
| `#FFF6E6` | `--amber-wash` |
| `#F3D9A8` | `--amber-line` |
| `#E0C48E` | `--amber-ring` |
| `#E9F4E7` | `--green-bg` |
| `#24602C` | `--green-ink-strong` |
| radius 999 | `--r-pill` (the library's pills, and `.sx-ns-num` on this page) |
| radius 20/16/14/12 | `--r-lg` (`.sx-` selectors only) |
| radius 3/2 | `--r-xs` |
| round dots | `50%` (class names hold `dot`) |
| type 30 | `--fs-display` (28) |
| type 20 | `--fs-page` (22) |
| type 19, 18 | `--fs-subpage` (18) |
| type 15 | `--fs-section` |
| type 13 | `--fs-body` |
| type 12 | `--fs-meta` |
| type 11 | `--fs-caption` |
| controls 44 px | `.btn-pill` 40 px (a pill button) or `.btn-lg` 40 px |
| strips and calendar cells 44 px | 40 px |
| rows | keep 68 px |
| example cards 64 px, two lines | one 40px line: time, title, then the sub-line in `--ink-2` |
| switch 36×22 | the shared `.switch` (32×18) |
| card shadow `0 1px 2px` | none (no resting shadows) |
| calendar shadow | `var(--shadow-pop)` plus `1px solid var(--line-2)`, wide only |
| picked calendar day, solid ink | `--field` fill, `1px solid var(--ink)`, ink text (a selected filter) |

**The line of runs** (One after another; boards "runs wait in line", 2026-12-12). Each line is a head (`.sx-line-head`)
over its waiting cards. The head's mark sits on the rail 18px left of the cards: `.sx-live-dot` (an `--ink` arc on a
`--sess-line` track, on a `--bg` disc) for a running run, `.sx-time-mark` (the clock in `--ink`) for a start time, and
12px dots for how the run ended: `.sx-bad-dot` (`--red-ink`), `.sx-done-dot` (`--green`), `.sx-wait-dot` (hollow,
`--group-line` edge). The head's own rail (`.has-rail::before`, `--sess-line`) runs from under the mark to the first
card's rail, so the line reads as one. The state text is `--ink-2`, or `--amber-ink-strong` for every warn state (ended with an error, was stopped, did not
start, paused, interrupted); *Open
run* is a Link button (`.link-btn.link-btn-ink.link-btn-line`: ink, 600, underlined, 24px to press). The live mark's halo
(`sx-live-halo`, 2s) is the page's one animation and is off under reduced motion. Under 760px the page keeps 26px to the
cards' left edge, so the marks stay on screen.

**The New schedule dialog** (`#schedule-dialog`; `ui/public/scheduled-runs/schedule-dialog.mjs`,
`ui/public/scheduled-runs/schedule-dialog.css`) is drawn from boards 6-8 of the same mockup. Its rules are `.sx-ns-` classes
in their own part, listed right after `scheduled-runs/schedules-page.css`. It is a `.viewer-modal` (the app's backdrop and
centring) with a `.dlg` card whose regions carry their own padding (the card sets `--pad-card:0`, so the regions do not
bleed). Pressed chips and day chips are a selected filter, as the picked calendar day: solid ink stays the primary
button's and the first of the three next-start pills'. The task is a `.textarea.textarea-lg`, the presets, quick picks and days are
`.filter-chip.filter-chip-pill` (a day adds `.filter-chip-round`), the start pills are `.time-pill.on-field`, More is `.link-btn.link-btn-quiet.link-btn-tall` (grey, the text's weight) and Change, Change
of the timezone and Try again are `.link-btn.link-btn-ink.link-btn-tall`. Close, Cancel and Schedule are library pills (`.btn.btn-pill`:
Close is `.btn-quiet.btn-icon`, Schedule is `.btn-primary`) and obey every rule of
the button audit; the chips and the text buttons are library controls (`.filter-chip`, `.link-btn`). Schedule is a plain
`.btn-primary.btn-pill` (16px sides, weight 600). The card is `.dlg.dlg-sheet`. At 560px and below
the dialog fills the screen (no corner, no shadow) and Cancel and Schedule share the foot's width; at 720px, the boards'
width, it stays the drawn card. Reduced motion drops its rise.

| Board | Part |
|---|---|
| card max-width 640, radius 24, shadow `0 16px 48px` | `.dlg-sheet` (`--r-lg`, `--shadow-sheet`, `wr-rise`) and `width:min(640px,100%)` |
| head padding 20 28 4, body 12 28 24 (gap 26), foot 16 28 24 | the same, on `.dlg-head`, `.dlg-body`, `.dlg-foot` |
| title 22/600 | `--fs-page` |
| close 44×44 round | `.btn.btn-quiet.btn-pill.btn-icon` 40×40, `--ink-2` |
| step 15/600, number 24×24 round | `--fs-section`; `--r-pill`, `--ink` fill, `--on-ink`, `--fs-meta` |
| task min-height 84, radius 14, `#F6F6F4` | `.textarea-lg`: 84px (after the global textarea's 120), `--r-lg`, `--field` |
| selects and date/time fields 44, radius 12 | the house 32px field |
| chips and day chips 44, radius 999 | `.filter-chip-pill` (+ `.filter-chip-round`): 40px, `--r-pill`, `--line-2` edge, `--panel`; hover `--hover-outline` |
| pressed chip or day, solid ink | `--field` fill, `1px solid var(--ink)`, ink text, 600 |
| option row 56, radius 14; on: ink line, `#F6F6F4` | 56px, `--r-lg`; `is-on`: `--ink` edge, `--field` |
| check panel radius 16, `#F6F6F4` | `--r-lg`, `--field` |
| sentence 17 | `--fs-subpage` (18) |
| next-start pills, first in ink | `.time-pill.on-field`; the first `.is-next` |
| More and Change 44 | `.link-btn.link-btn-tall`, More `.link-btn-quiet`, Change `.link-btn-ink`: 40px, underlined, no border |
| warning | `--amber-wash`, `1px solid var(--amber-line)`, `--r-sm` |
| error | `--red-ink` |
| Cancel and Schedule 44, radius 999 | `.btn.btn-pill` 40px |

### Composer bar
The chat composer's row is compact (`.ask-composer-row[data-bar="compact"]`): project, Requirements and Sets are
icon buttons, and each icon button names itself in a styled tooltip. The words sit in the button's `data-tip` (the
button keeps its `aria-label` and has no `title`, so the browser's own tooltip never doubles it); the tip is drawn
above the button on hover or keyboard focus after .3s, and never while a menu of the row is open. Only the
composer row draws it (the rule is scoped to that row). A tip is `display:none` at rest, never a box laid out at
opacity 0.
The lead row above the field holds the intent pin, and nothing else. Between the field and the bar there is nothing.
#### Lock tip
A locked run page control (the PR slot's or a head button) says why in `.rd-tip` (`role="tooltip"`, named by the button's
`aria-describedby`), never a native `title`, which opens over the status line. It has the Composer bar tip's look
(`--ink` fill, `--on-ink`, 500 11px/1.3, `--r-sm`, 5px 8px), is drawn above the button and right-aligned
(`bottom: calc(100% + 8px)`), wraps at `min(320px, 100vw - 32px)`, and shows on the host's hover with no motion:
`display:none` at rest. It is its own element, not the Composer tip, because that one is an `::after` scoped to the
Composer row and cannot carry the id `aria-describedby` needs. A disabled button takes no focus, so keyboard and touch
users read the same reason on the linked status line. In the PR slot the tip is the control's sibling; a head button
sits in `.rd-tip-host`.
### Table
`.table-wrap` > `.table`: 12px / 600 `--ink-2` headers, 13px cells, 8px 12px 8px 0 cell padding, one `--line` under
each row, no outer box. Under 560px it stacks one block per row using each cell's `data-label`; it never scrolls sideways.
### Charts
A chart has a fixed height that does not grow with its width: the Cost and value chart about 260px, the overview
charts (Statistics, Team metrics) about 180px. Axis labels are 11px `--ink-3` and legends 12px `--ink-2` at every
width, so chart text is never drawn in a fixed viewBox that is scaled to the card (that is how a 560 × 240 viewBox
became 461px tall with 20px axis text). Tooltips are 12px. Bars and areas use the status and neutral tokens; blue is
never a bar. Every chart card has a legend; a one-series chart's legend names the series and its total.
### Empty, loading, error
Empty: one `.empty-line` (13px `--ink-2`) plus one quiet action. Loading: `aria-busy="true"` on the list, nothing for
300ms, then one `--ink-2` line (`Loading runs…`); no spinner and no skeleton. Error: `Could not load …` in
`--red-ink-strong`, the reason and `Nothing changed.`, then Try again and a quiet Details; never the raw error.
The line's first words are its `.el-t` span; an error line is `.empty-line.is-err` with `role="alert"`, its `.el-t` in
`--red-ink-strong` and the reason in a plain span under it (the Design library).
### Toasts
`notify({ tone, title, detail, action, key, timeout, subject })` (`ui/public/feedback.mjs`): ok and info close after
5s; warn and err after 10s, 20s with an action; hover or focus pauses. An explicit `timeout` wins (0 stays). A toast
never moves focus. A toast about one thing names it in `subject` (`projectSubject`, `chatSubject`):
`dismissSubject` removes it when that project is removed or that chat is deleted.
The stack rests at the bottom and lifts clear of any row that holds a `.btn-primary` (set `.btn-primary` on a row's
primary action and no page needs a toast rule of its own).
The title is at most 6 static words ("Could not open the workflow"). Names, ids and paths go in `detail`; a raw error
goes in `detail` too, never in the title, and behind a Details action when it is long. The one named exception is Add
to group's "Added to Auth rework": the group's name is the title, the item (or "3 runs") the detail (Group picker).
### Modals
`.dlg.dlg-sheet` is a sheet: the card sets no padding and each region carries its own (head 20px 28px 4px, body 12px 28px 24px with a
26px gap, foot 16px 28px 24px over a `--line` rule), on `--panel`, the 12px corner and `--shadow-sheet`, with the `wr-rise`
entrance. At 560px and below it fills the screen. The card sets its own width. The New schedule dialog is one.
`confirmModal({ title, message, confirmLabel, danger })` (`ui/public/app.js`): a destructive confirm names what goes;
only inside a confirm is `.btn-danger` solid red. Footer actions and the head Close are 32px `.btn`; inline field
buttons stay 28px; the card keeps the shared 24px padding (checked by the theme proof's `dialog-sizes`).

Dialog anatomy (`ui/public/dialog-layout.mjs`): a `.viewer-modal` card that can outgrow the window carries `.dlg` and
three direct children. `.dlg-head` holds the hero, title and subtitle (and head actions such as Close); `.dlg-body` is
the only scroller; `.dlg-foot` holds the status line and the action row. Head and foot never scroll away, and a 1px
divider appears only while content sits under them. Static dialogs write the wrappers in their feature's markup part
(`ui/public/FEATURE/*.html`); a JS builder calls `layoutDialog(card, { head, foot })`. Keep the card's 24px padding
(the regions bleed over it). Seams are the body's padding, `--dlg-gap-head` / `--dlg-gap-foot` (default 18px / 14px):
set those, never a margin. Never add a sticky header with negative margins, and keep a nested scroller only for a
bordered box (a list or a preview) that is bounded on purpose. Under 640px of height the head compacts (smaller hero,
tighter gap) but stays. The Marketplace's `.mk-dialog` / `.mk-sheet` follow the same model with their own class names.

Keyboard shortcuts sheet (`ui/public/keys-sheet.mjs`): the one sheet listing the list keys, opened by `?` on a list page
or View › Keyboard shortcuts. A 760px `.card` dialog in the shared anatomy: two columns of divided rows (label left, key
chips right, "or" between alternatives), stacked under 640px, and a foot with a 12px note and Close. Its `kbd.kbd`
chips share the top search's `.tsearch-kbd` rule; there is no second key-chip style. Esc, Close or the backdrop close it
and hand the focus back to the opener.
### Mark tile
`span.mdl-mark` (`markTile` and `modelMark` in `ui/public/models/brand-marks.mjs`, CSS in
`ui/public/models/models-page.css`): a model's, harness's or provider's brand mark on a tile that is white in both
themes (`--mark-tile`), 1px `--line` border. The default tile is 28px with a 6px corner and an 18px image (a Catalogue
row, a role tile); `.sm` is 18px with no tile, border or corner and a 16px image (facts, pickers, menu rows); `.lg` is
36px with an 8px corner and a 22px image (a group or fold row head, a harness tile, the side panel, the model form);
`.xl` is 48px with an 8px corner and a 30px image (Claude Code's harness tile, which grows it to 72px). `.blank` is a
service with no one vendor (Speech, Image generation, Sound) or an unknown key: a `--field` tile with an `--ink-2` line
glyph (`.sm.blank` keeps the fill). `.own` has no border and a white mark on a 135° gradient (the bag in `--on-mark`,
the worca mark's mask inverted to white): your own model wears the worca mark on `g-blue`, a plugin's model the
Marketplace bag on `g-indigo`, `g-teal`, `g-pink`, `g-blue`, `g-lime` or `g-slate`, picked from the plugin's name. The
worca mark is 20px (26px on `.lg`), the bag a 16px glyph (20px on `.lg`); `.sm.own` keeps an 18px tile with a 4px
corner and a 13px mark (a 12px bag). Use it wherever a model, harness or provider is named by sight. The tile is the
only place brand colour appears. Never tint a word, a chip or the page with a brand's colour, and never put a brand's
own mark on a coloured tile.
### Icon picker
`.aip-root` (`ui/public/agent-icon-picker.mjs`, CSS in `agent-icon-picker.css`), the Agents form's Icon field. The
trigger `button.aip-preview` is a 32px field (`aria-haspopup`, `aria-expanded`): the same 26px `.wfl-ic` tile the
Library rows and the canvas show, the icon's name in `--ink-2` ("Default icon" when none is set) and a 12px
`chevron-down`. A click opens `.aip-panel` under it: `--panel`, 1px `--line`, `--r-md`, `--shadow-pop`,
`min(320px, 90vw)`. Inside, top to bottom: the search field (`.input`, the placeholder is its only label, an
`aria-label` names it), the gallery, Upload image and Paste markup (`btn btn-sm`), the paste box (`.textarea`) and the
staged upload, then one status line. The gallery is a grid of 32px `button.aip-tile` (`aria-pressed`, `--r-sm`, a
26px picture); the picked tile has an `--ink` ring. "Default icon" (the sun placeholder) is always the first tile while
the search is empty, and picking it clears the icon; there is no separate Remove button. A custom tile carries a
`button.aip-tile-x` remove control in its corner, shown on hover or focus (16px) and always on touch (24px). An
uploaded or pasted icon waits in the staged row: a full-width name field (`.input`) over Cancel then Add to gallery
(`btn btn-sm`, `btn-primary` last). The panel closes on a pick, Escape, a press outside it (capture-phase
`pointerdown`, as `menu.mjs`) or focus leaving, but never while an icon is staged. A refusal is `--red-ink` in the
status line and clears on the next action and on close. The trigger, tiles and remove control are listed as controls
in `tools/button-audit.mjs`.
### Fold row
`section.drow.drow-stack.mv-pv-card[data-row]` holding `button.mdl-fold.row-btn` (`aria-expanded`, `aria-controls`) and
its `div.mdl-fold-body` (`ui/public/models/providers-tab.mjs`): one provider or service on the Models page's Providers
tab. The head is a Row button (no border, the `--hover` fill and 6px corner on hover, an inset ring on keyboard focus),
at least 48px with 8px above and below: a 28px caret (a 16px chevron in `--ink-2` that turns down while the row is
open), a 36px mark, the name (13px / 500, `--ink`) over one summary line (`.mdl-fold-sum`, 12px `--ink-2`, one line
with an ellipsis: `openrouter.ai · 8 requests at a time`), then the State word at the right. Closed, the body is
`hidden`; open, its fields sit under the name (88px in, 20px below). Several rows can be open at once; an address
(`#models/providers/openrouter`), an error on the row or a GitHub Copilot sign-in in progress opens its row. At 560px
of container width and below (`@container drows`) the State word takes its own line under the text and the body loses
its indent. Use it for one
thing whose settings fold under a one-line summary. Never a box per row (the `.drow` divider splits them), and never a
state colour in the summary.
### Side panel
`aside#model-panel.mdl-side` (`renderModelPanel` in `ui/public/models/catalogue-view.mjs`, in `#model-panel-host`):
the Catalogue's open model, over the page's right edge under the top bar at full height (`position:absolute`, z 30:
under Ask's column where it covers the page, at 1080px and below, and under the panel's own menus), `min(420px,100%)`
wide and the full width at 860px and below. `--panel`
fill, a 1px `--line` left edge, `--shadow-sheet`, 20px 24px 24px padding; it scrolls on its own, and with Ask's column
open above 1080px it stands left of the column. Its head: a 36px mark, the name (15px / 600) over its State word, and a
28px quiet Close (`.mdl-side-close`, `aria-label="Close"`). Then one row of actions, as the model's source allows (Test,
Edit, Duplicate, Edit a copy or Promote to global; ⋯ at the right end for your own models), and its sections (the facts
`dl.mdl-facts` with a 112px column of 12px `--ink-2` labels, Limits for a translated model only, Used by), each opened
by one `--line` with 20px of space above and below it. It is not modal: no `role="dialog"`, no backdrop, and the
list stays usable. The open row takes the `--row-selected` fill (`.mdl-sel`); a click on another row shows that one; a
click on the open row, Close or Escape closes it and gives the focus back to the row. Use it for a long list whose rows
are compared: the list keeps its place while one row's detail is open. Never a page of its own for one row, and never
a modal.
### Save bar
`div.mdl-savebar` (`ui/public/models/jobs-view.mjs`): one bar for the whole Jobs tab, drawn only while its picks differ
from what is saved (`hidden` otherwise). Sticky at the tab's bottom (z 2), `--panel` fill, a 1px `--line` border, 8px
corner, 10px 12px 10px 20px padding, no shadow. On the left a 12px `--ink-2` note, `1 unsaved change` or `N unsaved
changes`; on the right a 32px `Discard` (`.btn.mdl-discard`) and the primary `Save` (`.btn.btn-primary.mdl-save`),
which reads `Saving…` and is disabled while it saves. A save sends only what changed and says `Saved.` in a Toast; a
refusal goes on the tab's message line and keeps the picks. Use it for a tab whose picks are saved together. Never a
Save per row or per card, never a shadow, and never shown with nothing to save.
### Dialog step head
`ol.mdl-steps` (`aria-label="Steps"`; `ui/public/models/add-model-dialog.mjs`, and the model form's head in
`ui/public/models-view.mjs` when Add model leads to it): the step names in a Dialog's head, on the title's line before
Close: `1 Where it runs`, a 12px `--ink-3` rule, `2 The model`. 12px / 500 `--ink-2` on one line, no box, no border and
no number disc; the current step is `li[aria-current="step"]`, `--ink` at 600. Hidden at 860px and below, and left out
when there is one step to take (Change where it runs); the title and the foot (Next on the first step, Back on the
second) still say where you are. Use it
for a setup of two or three steps in one Dialog. Never a coloured step bar, never a step you click, and never the only
way back: Back sits in the foot.
### Harness tiles
`div.mdl-hx` (`role="group"`) of `button.mdl-hx-t` (`aria-pressed`; `ui/public/models/harness-tiles.mjs`): one tile per
harness, picked by sight, on the Jobs tab (Expert) and in Add model's sign-in step. A 6-column grid with 8px gaps, two
per row at 860px and below. A tile has 10px padding, a 1px `--line` border, an 8px corner and the `--panel` fill: its
36px mark, the name (12px / 600, one line) and its State word at 11px with a 6px dot (`Ready`, or the short not-ready word
of `ui/public/models/harness-state.mjs`: `Not installed`, `Can't run`, `Not signed in`, `Locked`, else `Not ready`; on
the Jobs tab `Ready · Default for new runs`); a Beta chip sits in its top corner. `.best` (Claude Code) spans two columns and two
rows, with 16px padding, a 72px mark, a 15px name over a 12px State word, a 24px tick disc and the `Best performance`
chip (`.badge.mdl-best`, white on worca's blue gradient); at 860px and below it keeps the full row at one row's height.
`.on` (the pick, `aria-pressed="true"`) is a 1px ink edge and a 20px ink tick disc in the bottom corner
(`svg.mdl-hx-check`). `.off` (not ready) puts the name in `--ink-2` at 500 and the mark's image at half opacity (its
tile stays), still pickable, the reason in its tooltip; a locked tile is disabled, dimmed the same way, with the lock's
reason as its tooltip. Hover is the `--hover-outline` edge. Never an ink fill for the pick, and never a recoloured mark.
### Role tiles
`div.mdl-tiles` of `button.mdl-tile` (`aria-haspopup="menu"`, `aria-expanded`; `ui/public/models/jobs-view.mjs`): the
Jobs tab's three roles (Deep thinking, Everyday tasks, Quick jobs), each the button of its own model picker. Three equal
columns with 12px gaps, stacked at 860px and below. A tile has 16px padding (`--pad-tile`), a 1px `--line` border, an
8px corner and the `--panel` fill: the role (13px / 600) over what it does (12px `--ink-2`), then the model at 15px / 600
with its 28px mark and a chevron at the right, then its effort (`xhigh effort`, `Model default effort`). An unset role
reads `Each job's own default`. Hover is the `--hover-outline` edge; open (`aria-expanded="true"`), a 1px ink edge. A
pick goes into the tab's unsaved picks and shows the Save bar. Never an ink fill, and never a select inside the tile.
### State word
`span.mdl-st` + `.ok`, `.need`, `.fail` or `.off`: the Models page's one dot and one word, in Catalogue rows and group
heads, the Side panel, Fold rows, Harness tiles, Add model and the model form. 12px / 500 on one line, an 8px round dot
(`::before`) 7px before the word. `.ok`: a `--green` dot and an `--ink-2` word (`Ready`, `Connected`, `Key set`).
`.need`: an `--amber` dot and an `--ink` word (`Needs key`, `Needs sign-in`, `Needs setup`). `.fail`: a `--red` dot and
a `--red-ink-strong` word (`Key ${VAR} not set`). `.off`: a hollow 2px `--slate` ring and an `--ink-2` word (`Not
connected`, `No key`, `Not ready`). A Harness tile draws it at 11px (12px on Claude Code's) with a 6px dot 5px before
the word and a 1.5px ring. Use it for a thing's readiness on the Models page; the fix is a button of its own beside it.
Never a chip or a badge for a state, and never a state colour elsewhere in the row.
### Models tabs
`nav#models-tabs.tabs.mdl-tabs` (`aria-label="Models"`) of `a.tab.mdl-tab` (`ui/public/models/page-tabs.mjs`): the Models
page's header, Catalogue, Jobs and Providers (`#models`, `#models/jobs`, `#models/providers`), each a link with a 16px
line icon (`layers`, `briefcase`, `cloud`) before its name. The shared Tabs skin: 32px, 13px / 500 `--ink-2`, no box;
the open tab (`.on`, `aria-current="page"`) is `--ink` over a 2px ink underline. Catalogue carries its count,
`span.badge.mdl-tab-count`: the listed models (hidden built-ins are not counted), hidden until the list has loaded. The
`mdl-` hooks set layout only: the strip sits 4px down and the head's actions (⋯ and Add model, on the Catalogue) 4px
up, so the head keeps one height on every tab; at 760px and below the actions wrap under the strip. Never a page intro
above them, never a boxed tab, and never a colour of a tab's own.

### Model picker (columns)
`div.menu.mdl-cols-pop` (`role="dialog"`, not modal; `openModelColumns` in `ui/public/models/model-columns.mjs`, CSS
in `ui/public/models/models-page.css`): one step's model, picked as harness › provider › model, on the Chat run card's
Agents rows, New run's Agents rows, the Requirements run setup's agent rows and the Workflows view's Model button and
Model field. Its trigger on the Chat run card, New run's Agents rows and the Requirements run setup is
`button.mdl-pick` from `modelTrigger` (same module): a select's contract (`value`, `disabled`, one
bubbling `change`) plus `data-engine`. Appended to `<body>`, fixed, placed under its trigger with
`placeFlyout`; `min(672px, 100vw − 16px)` wide (below 688px it scrolls sideways), its columns `min(420px, the room)`
tall. The Menu skin: on top `button.menu-item.mdl-cols-inherit` (**inherit** at 500, the host's hint in 12px
`--ink-2`, the tick last when nothing is picked), a `.menu-sep`, then three columns, 204px, 214px and the rest, split
by 1px `--line` rules, each an 11px / 600 `--ink-2` head over a `listbox` of `option` rows that scrolls on its own.
Harness: the 18px mark, the name, `.badge` **Default** on the run's harness, a chevron; only the harnesses that are
ready, plus the run's harness and the one of the current pick (every harness until the readiness is read). Provider:
the name over its State word (`Ready`, `Not ready`, `Needs key`, `Needs sign-in`, `No models yet`) and a chevron, 44px.
Model (`Model · N`): the name, a 12px `--ink-2` note (*also on OpenAI Codex*, or what it needs), the tick last. The shown
harness and provider and the picked model take `--row-selected`; a row that cannot be picked is disabled with its
reason as its tooltip. An empty column says `No models yet.` over a quiet small **Add model**. Keys: ↑ ↓ Home End in a
column, → or Enter into the next, ← back, Enter or Space picks, Escape closes; one Tab stop per column; no key reaches
the page. Use it where a step's harness is chosen with its model. Never a select of models across harnesses, and never
a coloured word for a state.

## Patterns
- Status line: "State · detail", for example "Failed · Review · Review Implementation". No colon forms. In a card head
  the two parts split: the state is the headline and the detail is the line under it (Card head).
- Say each thing once. When a row, chip or route row in the card says a fact, the head does not: the row wins over
  the head. The checks line, the base branch, Watch stopped and where the work is are the route's (Route); a result block never repeats the status line's state word.
- "?" only means Worca is asking. An amber dot without "?" is a PR problem. "!" means failed.
- Labels are 1–3 words. Plain words: never ids (`run:cc3b6fce`), raw timestamps or raw errors in visible text; ids
  belong in a tooltip.
- The feature is "Chat", not "Ask Worca".
- Page header: title, then one short intro sentence (`.page-intro`), then content. A full-bleed editor (Workflows) has
  no page header; the Marketplace's tabs are its header (Marketplace exceptions). The Models page's tabs are its header
  too: no intro, a line icon before each tab's name (Models tabs).
- Stat tiles hold numbers only. The run pages draw none: their time and cost
  are the Progress card's numerals. A list of chips goes in its own labelled row, for example the tag line of
  the run page, never stacked inside a tile or a numeral. The value is sans with tabular figures.
- Run and group pages share the bar (Back, a 28px chevron `Back to Runs`, in every layout; the breadcrumb
  `Runs › Run tags` beside it) and the one-line title (cut with "…" where the column ends; the cut is CSS only, the stored
  name is whole, its tooltip holds it). The pages differ below that.
  - **A run page** has no kind chip: a run in a group has no group row in its facts block, and the breadcrumb names and
    links its group. On a run page the bar holds the tools, Run after, the run's state buttons, the finished run's buttons
    and ⋯ (see Run header). Its header has no box: its edges are the tabs' and the content's, and under the title row it
    holds the state line (see Card head). The Progress card leads (its headline, Time and Cost, the run status line; see
    Run page cards and Run status line); the state line says the state, the project and the start time, and off the
    Overview the reason and the step the line is on. Then Now or Result beside Where the work is (its route ends with
    the branch's own buttons; the pull request control is the header's) and the Details strip (Group,
    Sandbox, Rerun, Worktree), each fact a cell. No PR bar, no kept-work, merge-back or Apply box: their actions are
    head buttons (the pull request control, Try it and Report are the header's).
  - **A group page** is one 1040px column (`.gpage`, a container): the bar with Stop run N (or Archive once nothing runs,
    never both) and ⋯ at its right; the title with its one status line under it (a status dot, the state word, the
    project, when the group started or finished; the kind reads in the breadcrumb's tooltip, there is no kind chip);
    the card; the tabs Runs · Decisions · Logs (Logs at Expert); then the Runs rail and a facts footer (Project, Starts
    from, Pull request, Tags; the footer is read-only. Pull request reads the sequence's setting, one or one per run, until
    there is one; then it is the PR's link, or "2 pull requests in review").
  - **The group card** (`.gcard`, 12px corner, `--panel`, a 1px `--line` hairline) has a headline that says where the
    chain is (`Run 3 of 5`, `Run 2 needs you`), a sub line, one help sentence, Time and Cost top right (under the
    headline at 390px), the line of runs (see Line of runs), and the action row (`.gcard-act`). The action row holds the
    state's own answer: an ask shows the blue `?` disc and Answer, a failure or stop the red `!` disc (Retry,
    Skip, Cancel the rest); the row itself is always `--field`, and Create PR, View PR ▾ or View PRs ▾ at its right. The question's own form, when a run
    asks, sits in `.gpage-question` under it and replaces Answer. A live update never moves the card: a repaint with
    the same rows keeps every node.
  - **The Runs rail** (`.gruns`) has one row per run: a mark on the rail (a bare check for a done run, a state dot, or a
    hollow grey ring for a waiting one), the number, the title (the row's link, stretched over it) with its status line
    under it, the current run's mini line, the PR chip, the time, the cost and a chevron. Waiting rows are muted with no
    time, cost or chevron. Under 720px the mini line goes, under 480px the time goes.
- The run page's ⋯ holds run-scope actions, the same on the live and saved pages at every level: Save as preset,
  Rerun, Away mode (while live), the tools only while the run screen is under 760px
  (Terminal Ctrl+`, Browser Ctrl+Shift+F, Files Ctrl+Shift+E; a disabled tool keeps its reason as its tooltip), then
  Report this run and Archive (Restore once archived). Archive asks
  "Archive this run?" and is disabled, with the reason as its tooltip, while a local copy is open or kept work waits.
  The bar makes no Archive button. Report this run is in ⋯; a failed run also shows Report in the header's
  finished-run group.
  ⋯ = this run; ▾ = this pull request.
- Runs navigation: every row opens its own page in the right pane and the list stays. A group row opens the group
  page; the ⌄ only expands. One row is highlighted at a time, the one whose page is open: a collapsed group whose run
  is open shows the lighter `--row-open` fill over its whole row; expanded, only the open run's row is highlighted.
  The one exception is the Chats column: a run open beside its chat is a selected row (`aria-current="true"`) over its
  chat's block (`aria-current="location"`), since both are on screen. With its runs folded, the chat row alone is lit.
  Rows inside a group draw no dividers; the group keeps its own divider before the next row. After Add to group the
  moved row takes the focus and the same `--row-open` fill for 1.5 s (`.is-landed`, static, so nothing to reduce): the
  one moment two rows are lit.
- Two row levels in the Runs list and the Chats column. A top-level row (a single run, Needs you, a group row) has a
  13px / 500 title over a 12px status line, and a run's line names the real step it is at ("Implementation · task 3 of
  8", "Paused at Decompose", "Failed at Implementation"), never a stage word. A group row is set the same; a 13px chain
  mark (`link`, `--ink-2`, tooltip "Chained runs", or "Group of runs" for a group with no order) between its ring and
  its title tells it apart. While its runs show under it and simply work it is its ring and its title alone; folded,
  ended or needing a person, its status line leads with where the group is ("Run 3 of 5"), then the rest, all in
  `--ink-2`. A group row has no count, no PR chip and no bar. Nested runs (a group's runs in the Runs list, the runs a
  chat started in the Chats list, `.runs-members-tree`) hang on one connector: a 1px `--ink-3` trunk down the left with
  a rounded branch to each run, the last run ending it. Each is one 28px line (40px on touch): a 14px ring 8px before
  its name (a group's runs lead with their number, "2 · Payment methods"), its link and its ⋯ (28px); no second line
  and no word on the right. A run under a chat ends with its PR icon only when its ring is not the PR's glyph already.
  A chat that follows runs shown under it is its title alone. A row inside
  a chat group is one line, 26px (40px on touch screens): a 12px / 400 title, then its status at the right (it drops
  the Working / Starting word its dot says and ellipsises first), then its PR chip; no label chips and no Independent
  tag. Short of room, the status gives way first, then the PR word, then the title; the 14px PR icon never shrinks. A
  member list where no row has a ⌄ has one action column for the ⋯, 28px (40px on touch), not the 56px tail; a list
  where any row folds keeps 56px for all, so its rows end on one line.
- Search is the top bar's "Search or ask" only. A list filter is chosen there ("Runs tagged hotfix", `label:hotfix`),
  not from a filter button in the list's header. The Marketplace's Browse search is one exception
  (Marketplace exceptions); the Models Catalogue's own "Search models" field, with its All, In use and Needs setup
  filter chips (Just imported after an import) and its Source select, is the other, and Connectors' Servers and Skills toolbars use the Catalogue's grammar (search, filter chips, Source select), a third; the Chat home's "Search designs" field at the right end of the Design tab's foot is a fourth.
- Phones: one 16px gutter; nothing scrolls sideways at 290px.
- Runs list order: Needs you (most urgent first), Running, Waiting, Recent. Each section is newest dispatch first (a
  run's start, a waiting ticket's creation); a section with no rows is not drawn.
- Day sections (Group by Date, Runs and Chats alike, `runs-list.mjs` `DAY_BUCKETS`): Today · Yesterday · Previous 7
  days · Previous 30 days · Older, by last activity, split at local midnights. Runs puts Upcoming above them, Chats puts
  Pinned. Every day section folds by hand; Older starts folded. A section head in either list is a meta label:
  12px / 600 / `--ink-2`, its count an 11px caption at the line's right end. Both View menus list Group by in one order (Date ·
  Project · Topic (Chats only) · None) with the day sections as Date's title, and the view chip names filters and a
  non-default sort, never the grouping.
- Chats list: the Runs list anatomy in the Chat page's column; the open chat's figures sit once in the conversation
  head as a readout control (`button.chat-head-meter`, 11px mono, like the cost breakdown's `.cost-bd-btn`), not a
  §1.2 button; sections Pinned, then the day sections; Archive is disabled while a chat replies, runs a command or follows a
  live run; an archived chat reads Restore, as a run does; New chat is the one + after the list toggle; a topic group
  keeps the list's earlier group anatomy (count, ⌄, members indented 16px, no dividers) placed by its newest chat; its sub line names its
  project or `N projects`; Group by Project files a group spanning projects under Several projects, never No project;
  Group by Topic shows one section per group, then Ungrouped; the group dialog's name field
  uses Smart run naming's Suggested chip only while that flag is on.
- Group picker (Add to group…, the Runs list and the Chats column, `ui/public/group-picker.mjs`): a combobox over one
  listbox. The focus stays in "Find or create a group"; ↑/↓ move the `.is-active` option and wrap, Enter takes it, Esc
  closes and hands the focus back. The order is New group… (the `plus` icon), then Recent (up to 3, this person's last
  used groups) and All groups (the rest, once), under sentence-case `.menu-h` heads. Typing drops the heads and New
  group… and lists the matches, then Create “release notes” unless the text is an existing name. Nothing is highlighted
  on open. The footer names the keys with `.kbd` chips. New group… opens the shared group dialog
  (`ui/public/group-dialog.mjs`, Smart naming in both lists). An add answers "Added to …" with Undo; a run already in a
  group moves, a run of a run sequence is skipped and the toast says so.
- Waiting says what it waits for: `Waiting · starts after Complete Design Language Rollout · run 3`,
  `Waiting · starts 14:00`. A group in Needs you leads with the reason: `Run 1 needs you · Checks failing`.
- Question options are divided rows: one --line between rows, no box per option; the picked row takes the --field fill
  and the 6px corner. Recommended is the neutral chip; a confidence is a 12px figure, never a bar.
- A pick-one option carries a round mark (a 16px ring; picked, an ink ring with an ink dot); a square check is only for
  several picks.
- An agent's note in a card is a short question line plus a formatted body (paragraphs, `code`, divided list rows)
  that folds after about six lines and opens in place.
- "Ask for changes" gives way to the field with Cancel and Send changes; Cancel gives the button back.
- The bar's primary names the waiting card's primary, and a click on it is that click.
- A destructive confirm says what goes in plain words ("Stop this run?", "Stop run") and opens on the safe choice.

### Marketplace exceptions
The Marketplace page (`ui/public/marketplace/`, design `docs/superpowers/specs/2026-10-19-marketplace-redesign/`) keeps the
catalogue structure that was approved, drawn with this system's tokens:
- Browse is a tile grid: one bordered `.mk-tile` button per plugin, 270px minimum, 16px padding, no shadow at rest or on
  hover. Every other list on the page stays divided rows, except the Marketplaces tab: one `.card.mk-mkt` per
  marketplace (board 4.1), with 16px 20px padding.
- A page-scoped "Search plugins" field and a facet rail sit beside the grid. Rail rows (`.mk-facet`) are 32px rows with a
  count and `aria-pressed`, the selected one on the `--panel` fill; they are not filter chips.
- No page intro: the tabs (Browse · Installed · Marketplaces, each with a count) are the header.
- Centred empty states: a 56px tile, a 15px title, at most one meta line and one action (or the inline add field).
- Kind colours (`.mk-t-*` on the hue families, glyphs on the `-ink-strong` shades) appear only in a plugin's monogram tile
  and as the rail's small kind dots. The update chip ("Update 0.3.0", "2 updates") is the page's blue status chip.
  Status chips there use `.badge.mk-chip-*` on the `-ink-strong` shades (4.5:1 or more); the global `.badge` tones do not change.

### Design stage exceptions
The Design page's stage (`ui/public/design/`) shows real agents at work, so it moves and colours what no other page does. These hold on the stage only.
- **Motion:** a cursor travels between the real elements its agent writes (up to 950 ms) and leaves when its process ends. Guides sweep. The camera zooms and scrolls by itself, at most 400 ms, only when the crew changes, until the person scrolls or zooms. Reduced motion: no travel, no sweep, no ease, no ghost, and the page never moves slower than a jump.
- **Crew colours:** agents wear the dark arms of the hue families (`--blue-ink`, `--teal-ink` …), with `--stage-lemon`, `--stage-coral` and `--stage-sky`, never violet. They identify, they do not mean a state, and they appear only on a cursor, its label, its HUD dot, its Agents row, its Plan row dot and, on a video, its scene's timeline block while the round builds. Waiting is `--amber`, as everywhere.
- **Grammar colours:** `--stage-blue`, `--stage-red`, `--stage-orange` mark what is being written, a guide or overflow, and what is being read.
- **HUD:** always dark, on any page or artifact. Its 2px line is `--blue`. A dot grows on hover.
- **Mono:** size tags (`p 500×58`) are mono: they name an element and its measure.
- **Decks and video:** while a deck or a video builds, every slide or scene is a tile carrying its number and job (`2 Problem`), its size tags read slide pixels, and a video also shows its timeline. A finished deck gets the rail and a finished video the transport.

## The registry (checked)

`tools/kit/registry.mjs` is the one list of library components: plain data, JSON-safe, no imports, under 1,000 lines.
Each entry has an `id`, a `name` that matches its guide heading, a `kind` (`control`, `field`, `chip`, `surface`, `text`,
`mark`), the owner stylesheets (`css`), its base class names, and its `variants`, `sizes`, `shapes`, `tones`, `states`,
`parts`, `guests`, an `example` template (or fixed `examples`), its `builder` (a function in `ui/public`, or `null`) and
the selectors it adds to the button audit. A **guest** is a feature class or id that an owner file still names, with the
reason; it is not a library class. `PATTERNS` lists the guide headings that are feature-owned or composed (run header,
chat widgets, side panel and so on), so no heading under Components is missing from the registry.

Three things read it: the look check (rule 3 above), the button audit (`tools/button-audit.mjs`) and `/kit`. A component
that is not in the registry is invisible to all three. `test/ui-registry.test.mjs` checks it in both directions: every
class it names has a rule in an owner file, and every class or id in a `design-system/*.css` file is one it names, so a
feature look moved into the library folder cannot hide there. Every `###` heading under Components is a component
name or a `PATTERNS` entry. The builders in `ui/public` (`button.mjs`, `badge.mjs`, `field.mjs`) ship with the app and
cannot import the registry, so each exports its own frozen vocabulary and `test/ui-builders.test.mjs` requires it to
equal the registry's.

To add a variant, size, shape or tone: the CSS in the owner file, the registry entry, this guide and a test, in one change.

## The kit (`/kit`)

A page that draws every registry entry, in light and dark, side by side, with every variant, size, shape, tone and state
labelled. One tab shows one entry: a row of group tabs (Controls, Fields, Chips and badges, Marks, Text, Surfaces,
Feature surfaces) picks the row of item tabs under it, and the hash names the open tab (`/kit/#kit-button`), so a reload
or a link opens it again. The name filter searches every tab at once. It is made from the registry and the real `/style.css`, so it cannot drift from the library.
Hover, focus and active are shown by mirroring the real rules in the browser (`:hover` becomes `.kit-hover`, same
specificity), not by copied CSS. Each theme is its own same-origin document (two iframes), because a `color-scheme`
wrapper flips the `light-dark()` tokens but not the checkbox ticks or inherited colour. Feature surfaces that are not
library components (log levels, diff lines, graph nodes) are drawn from `tools/kit/specimens.mjs`; the theme proof
(`npm run verify:theme`) injects the same page in place of the old fixture.

It is off by default. Set `WORCA_KIT=1` before `npm start` (see CONTRIBUTING). Unset, empty, `0` and `false` are off;
anything else is on. The variable is read once at server start. With it off, `/kit` is an unknown route: the same 200 with
the app shell as any other path, and `?jig=1` does nothing. The kit's code lives in `tools/kit/`, which the npm package and
the published image do not contain, so a hosted install cannot serve it even with the variable set. Its pages are read-only,
hold no user data, sit behind the same host, origin and session checks as the app, and send their own headers (the shell's
policy, except that the two panes may frame each other).

## The jig (`?jig=1`)

With the kit on, add `?jig=1` to any page (`/?jig=1#runs`) to load one module, `tools/kit/jig.mjs`, ahead of the app.
Routing uses the hash only, so the query survives navigation.

- **Inspector.** Hold Shift and move the pointer: the library component under it is outlined (the element itself or the nearest
  one around it, so the label of a button names the button) and the panel names its component, variant, size, shape,
  tone and owner file, or says "not in the library" behind an orange warning sign. A line says what it measures: text size, weight and font, box
  height and corner. It then lists every feature rule whose selector matches the component or the element under the
  pointer and sets a look property, as `property: value`, file and line. `@media` conditions are evaluated;
  `@container` conditions are shown as text. It says "set by", not "wins": the list is the rules that match, not the
  cascade's answer. While armed, it swallows the page's pointer, mouse and click events, so a click inspects and never acts.
  Shift up, any other key, a blur, a tab switch, or a pointer event without Shift disarms it. It does not arm over the text
  field that has the focus.
- **Token dock.** Sliders for `--r-xs`, `--r-sm`, `--r-md`, `--r-lg`, `--h-sm`, `--h-md` and `--h-lg` try a change on the live page.
  Values go to the root element's inline style and are never stored; a reload or Reset removes them. Copy puts a
  `:root{…}` block with only the changed tokens on the clipboard, to paste into `shell/self-hosted.css`.
  The button in its header collapses it to one line, which still says how many tokens are changed; the browser
  remembers a collapsed dock across reloads (only that choice, never a token value).

**Known gaps.** The jig and `/kit` read `/style.css`, so the extension sidebar's own stylesheet
(`extension/src/sidebar/sidebar.css`) is outside both. A fullscreen element (a fullscreen artifact) sits in the browser's top layer
and hides the jig until it exits. The jig shows rules, not the cascade, and it sees only the look check's properties.
The check's own misses are listed under "The rule".

## Do and don't
| Do | Don't | Why |
|---|---|---|
| Divided rows for lists | A rounded box per item | Boxes stack visual weight and read as unfinished |
| One 32px field | 48px full-width grey inputs | Height must match the buttons beside them |
| Tinted selected filter chip | A solid black selected chip | Solid ink is the primary button; a filter is not an action |
| Sentence-case labels | UPPERCASE kickers | They shout and break the type scale |
| A size from the scale (11, 12, 13, 15, 18, 22; 26 on the Chat home hero) | Half sizes (12.5, 13.5) or one-off sizes | Eighteen near-equal sizes read as noise; seven steps read as hierarchy |
| A fixed chart height | A chart that grows with its width | A 461px chart pushes the numbers off the screen and scales its own labels |
| The plus icon | A typed "+" | Glyphs render at the font's whim and are not one icon set |
| Ids in a tooltip | Ids in visible text | People read names, not engine ids |
| Shadows on menus only | Resting shadows | Shadow means "floats above"; at rest it is noise |
| Amber for needs-you | Amber as decoration | Colour must keep one meaning |
