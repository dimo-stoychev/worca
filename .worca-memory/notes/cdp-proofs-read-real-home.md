---
name: cdp-proofs-read-real-home
description: Writing, running or debugging a verify-*-cdp.mjs proof or headless-Chrome walk: host settings leak, known reds, designs, chat-layout, tool panel
paths: tools/verify-*-cdp.mjs, tools/lib/cdp.mjs, tools/proofs.json, test/cdp-lib.test.mjs, ui/public/design/**, ui/public/ask-panel.mjs, ui/public/tool-panel.mjs, ui/public/terminal/terminal-pane.css
updated: 2026-12-21T20:22:23.318Z
author: Denislav Prinov
---

## Proofs read the real home
Since 2026-12-21 all 24 proofs run on `tools/lib/cdp.mjs`: `startProofServer` sets HOME, USERPROFILE and WORCA_HOME, and
Chrome gets a free CDP port unless `CDP_PORT` is set. A hand-rolled walk or script that sets only `WORCA_HOME` still reads
`$HOME/.worca-cc/settings.json` (team note [[tests-read-real-home-settings]]): the host's `nightModeToggle: "on"` answers
mock clarify questions at once. Run proofs as `env -u ANTHROPIC_BASE_URL -u OPENAI_API_KEY -u FORCE_COLOR
GIT_CONFIG_GLOBAL="$HOME/.gitconfig" HOME="$(mktemp -d "$TMPDIR/h.XXXXXX")" npm run verify:<name>`.

## Changing a proof's code
`npm test` never runs a proof, and `node --check` passes a name whose import was dropped: a moved scripts proof failed
only when run. Before running, lint it for `no-undef`/`no-unused-vars` with eslint 9 and a scratch flat config (globals
from `node_modules/globals` plus `WebSocket`, `fetch`), fed through stdin: `node_modules/.bin/eslint -c <scratch>/cfg.mjs
--stdin --stdin-filename tools/__probe.mjs < <file>` (a path outside the config's base is "File ignored"). Compare check
NAMES before and after (mask numbers), not only counts. To prove `--root` is honoured, break one CSS rule in a scratch
`git archive` copy and expect reds with `--report-only` still exiting 0.

## Reds that are not yours
- `verify:theme` `one button style` on `button.btn.btn-sm.toast-act` "See what to add" (`long-label`, `project-actions`): a
  one-time `readiness-added` toast race. Re-run.
- `verify:chat-layout` red since `53ff942f8` ("the finished mock run ended"), even on the checkpoint: attribute to base.
- `verify:design-stage` "overlay within one frame" (~33 ms, scale 1) and "the box covers the stage during the ease" (live frames:
  "short in 1, least margin -0.6 px"; red 2 of 4 on the checkpoint, 2026-12-21): timing flakes, re-run.
- `verify-run-status-rows-cdp` is red on the checkpoint too: compare check names.
- A proof mounting rows on an overlay uses the pane's real background (`.runs-list-pane` is `--panel`, not `--bg`), and samples
  slots on every row fill (amber `.is-needs`, selected).

## A proof that is red now and then: two causes in the proof, not the page (2026-12-21)
- **A click at (0,0) or beside its target.** A page that loads shows a part, hides it for a moment and moves it as data
  arrives (New run's `#start-more`). A `click()` that measures once then hits the top bar; `verify:schedule-dialog` (17)
  was red 4 of 8 runs. Waiting only for `getClientRects().length` still missed 2 of 72; waiting until the box is the same
  in 5 reads 50 ms apart missed 0 of 72. To see it: log every `mousedown` target with a capture listener.
- **A colour read inside a CSS transition.** `verify:scripts` (9) reads `.ins-select` right after the theme switch and gets
  the old theme's value (2 of 5 on a Mac in Dark). Wait for the value to settle, not for a frame.
- Two green runs prove little: run a proof 4 times or more, some beside other proofs, before CI lists it. Most take a free
  port, so three lanes side by side work; the ones with a fixed CDP port cannot run twice at once.

## Designs
- The design start page is gone: `#design`, `#chat/new/design(/all)` land on `#chat` with the Design tab; `#design` and `/all`
  open Your designs (`.chat-feat-designs`, `a.dz-tile`, under `.chat-page > .chat-convo > .chat-home`). No `.dz-start-in-chat`
  or `[data-view="design"]`. Open state in `localStorage` `worca-cc.chat.designsOpen`: clear before a closed-list check.
- "Heading doesn't move": `click()`/`fill()`/Show fewer scroll, so measure `rect.top + scrollY + Σ ancestor.scrollTop`.
- The model pill is Advanced only (`[data-ask-model-btn]`): `POST /api/settings {uiLevel:'advanced'}` first, or `click()` waits
  30 s. `.dz-set-pop` opens upward; `.ask-pop` menus open downward over the kind buttons.
- Seed: HOME/USERPROFILE/WORCA_HOME (+ `WORCA_TEST_ALLOW_HOME_FALLBACK=1`) in the script's env, `import()`
  `design/store.mjs` `createDesign({kind,title})` before spawning `ui/server.mjs` (`WORCA_FLAGS=design WORCA_MOCK=1`, free
  port) as `verify-design-stage-cdp.mjs`; launch Chrome with the REAL HOME. "As before": `git archive <ckpt> | tar -x -C
  <scratch>/base` with `node_modules` symlinked.
- Design bundle boards hold no text (`<dc-import name="Main" preset="…">`): copy sits in the bundle's shared template file.

## verify:chat-layout (CI `cdp`, ~1 min per mutant; never edit the mutated file while it runs)
- The seeding process must `await gitState()` before `validateProposal`. A card without `sourceBranch` shows the picker only
  if the proof PATCHes its project to `require` before and `current` after (`null` gives current).
- `TIP()`'s `srcTail` passes while the head is squeezed (measure the head; rects ignore clipping: `featInside`).
- Scope queries to seed ids and wait each seed's FINAL state (page-wide counts flake); run timing checks twice or under load.
- **Seed budgets with the DEFAULT setting's state** (picker vs branch name) and fail if absent (`measured.picker`). A
  `flex-wrap:wrap` line wraps a nowrap ellipsis span whole instead of cutting it: each new line kind gets a one-row check.

## Tool panel (`npm run verify:tool-panel-head`)
- Chat tool icons need a chat pinned to a project (`store.updateThread(id, { context: { projectKey } })`), else `noProject`.
  Click `.chat-page:not([data-host="dock"]) .chat-tool-icons .tool-icon[data-tool-kind="<k>"]`, wait for
  `.term-pane.tool-panel:not([hidden]) .tool-body[data-kind="<k>"] <bar>`; clear `localStorage['worca-cc.tools']` per load.
- Design: `createDesign({kind:'web'})` before the server, load `#design/<id>` (opens its own chat); its Design icon opens
  `.dz-stage-head`. Changes is not registered (cannot open). Terminal spawns a real shell (`.term-context` shows cwd).
- Run page: icons move to the header: `#run-detail .rd-bar-end > .tool-icons .tool-icon[data-tool-kind]` (not `.rd-bar
  .tool-icons`; a plain descendant query hides it). `.rd-bar` is `display:none` at 1440 until the panel opens (runs area
  ~756px, `data-layout="slide"`, bar ends y=101): measure only after (check `getClientRects().length`). Icons are disabled
  until a pipeline id (`BLOCKED.pending`): poll `GET /api/runs?projectDir=` until `live.id !== runId`, load `#running/<runId>`.
  Mock `wf_default` parks at Clarify, so the page stays live. A closed panel re-reads page context only on open or page move.
- Heights (first `:root`): `--topnav-h` 48 (`.topnav`, `.brand`, `.tool-head`), `--chat-head-h` 52 (`.chat-head`,
  `.dz-stage-head`, panel first bars only under `body.view-chat`; elsewhere content-sized, matching `.rd-bar`). Pins:
  `ui-topnav-shell`, `ui-sidebar-compact`, `ui-terminal-layout`, `ui-chat-widgets-css` (widget column `margin:52px` follows the
  head height).
- **The panel is shared by every host: compare bar bottoms with each page's lines** (a global 52px left a 1px step beside the
  live run page): `POST /api/run {…, mock:true}`, open the icon, compare with visible bottom borders between y=50 and 150.
  Page-specific heights go under `body.view-<page>` (the pane is a `body` child).
- A strip button on the tab's centre covers the hairline: keep `background-clip:padding-box` and use `background-color`, never
  the `background` shorthand (resets the clip).
