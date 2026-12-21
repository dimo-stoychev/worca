---
name: new-stylesheet-hidden-pins
description: Planning or reviewing CSS, a stylesheet part, an icon, a [hidden] rule or a design-system edit: pins outside the feature's tests, [hidden] and grids
paths: ui/public/**/*.css, ui/public/parts.json, ui/public/icons.mjs, docs/design-system.md, test/ui-chat-widgets-css.test.mjs, test/ui-chat-run-cards-css.test.mjs
updated: 2026-12-21T19:14:50.484Z
author: Denislav Prinov
---

`--related` is useless here (a `package.json` change selects the whole suite, `icons.mjs` alone 678 files): name these files in
the run list by hand.

## `ui-design-language` (scans the ASSEMBLED style, every part; skips `@keyframes`)
- Violet: any rule outside `VIOLET_OK` naming `var(--violet` fails, custom properties included (colour the element directly,
  list that exact selector); the JS scan bans `tone: 'violet'` / `var(--violet` in ui/public `.mjs`.
- `var(--r-pill)` only on `.switch`, `.rl-*` and `wgPart` (selectors STARTING `.chat-widget`, `.chat-widgets-chip`,
  `.chat-run-`, `.chat-piece-`); `--r-lg` only on `.rpc-card` and `lgPart` (end-anchored per comma part, reads only the
  `border-radius` shorthand; `.x .rov-card` passes, `.rov-card.rov-extra`, `.rov-card:hover`, `:is(.a,.b)` fail). A
  pill/large-radius mockup needs its own dated prefix helper in both asserts (precedent `wgPart`) or snaps to house shapes: the
  person's call, say which in the plan (such a prefix covers shapes only, not the pressed-ink rule).
- `OFF_SCALE` heights (26/31/34/36/43/44/55/78) fail where the last compound has a control word (`tab seg btn chip preset act
  folder switch button`): a 44px button becomes `.btn-lg` (40). Rows are free. `50%` corners need a `ROUND` name (`dot`,
  `-ava`, `knob`…).
- No resting `box-shadow`; `--shadow-pop` only on a FLOATING name or a selector positioned `absolute`/`fixed`/`sticky`. Font
  sizes only from `--fs-*`.
- No solid ink on a pressed toggle (`:703`, ratchet `design-debt.json` `solidPressed`, never add to it):
  `[aria-pressed="true"]`/`.on`/`.active` + `background:var(--ink)` fails unless `.btn`/`.nav`. Use the selected-filter look
  (`--field`, 1px ink edge, ink text).
- Overlay shadow on a "no shadow" widget: `.chat-widget*` bans `box-shadow` in any state, and floating tokens need a FLOATING
  selector. What passes: `.chat-page[data-widgets-sheet="open"] > [data-chat-widgets][role="dialog"]`, role set only while open
  (`ask-panel` test forbids a resting `[role="dialog"]`).

## Other pins
- `ui-shared-controls`: the same `color-mix()` recipe in TWO rules outside the first `:root` fails unless it holds `var(--c)` or
  `currentColor` (group them or tokenise); the guide's violet row starts `violet | \`--violet*\` | Labs only`; reads
  `bodyOf('.rd-sheet')` expecting `padding:var(--pad-card)`; removing a page card class (`.sched-feed`) means dropping it from
  `PAGE_CARDS` (`:459`).
- `ui-design-css` pins `/The named exceptions are the away screensaver .* and the Design stage/` without `s`: add a Motion
  exception on the same line.
- `models-page-tabs` pins `ICONS`' last two keys `briefcase`, `cloud`: never append at the end.
- `ui-chat-style`, `ui-pr-controls`, `ui-chat-run-card` `glyphOf` returns the FIRST key with a glyph: a new glyph is unique.
- `ui-theme-tokens`: a colour token is `light-dark(A,B)` in the FIRST `:root` of `self-hosted.css` (`transparent`,
  `color-mix()` are not literals). `extension-css`: every `:root` token reaches the sidebar. Also run `extension-css-coverage`.
- `ui-functional-css`: replays `display` so global `[hidden]` wins (no `display:…!important`, no CSS nesting); a new red `ROWS`
  temp rule needs two classes (`!important` at 0,1,0 never beats `[hidden]` at 0,2,0). `:154-162` takes the FIRST rule exactly
  `.rd-kv-row` expecting `display:grid` (a bare one in an earlier part hijacks it).
- `ui-run-line` `:424` (run-line right after run-card in parts.json); `ui-plan-panel` `:142-158` (`run-card.css` 960px grid);
  `ui-sidebar-compact` bans `\b298\b|\b76px\b` anywhere.
- Parts concatenate with nothing between: a new part ends with a newline.
- **A part with no one-line section header falls under the PREVIOUS part's block pins.**
  `marketplace-marketplaces-view` "the P7 CSS block" reads from `/* ── marketplace P7 ── */` to the next `/* ── … ── */` or
  `/* ---------- … ---------- */` line. `setup-assistant/setup-wizard.css` follows `marketplaces-tab.css` in parts.json with
  no such header, so every guide rule is under its bans: font sizes only `var(--fs-*)` (`inherit` failed), no hex or
  `rgba(`, no `box-shadow`, `text-transform` or `border-left`. Red in the full suite only (setup guide, 2026-12-13).
- `models-menu-leftovers` "nothing of the old pages is left" scans all of `ui/public`, comments included, for `GONE` words
  ("Roles card" matched the comment "the Roles cards' words"). Run it after adding any `ui/public` module.
- `split-by-feature-css` "real style.css": every depth-0 comment opening `/* ---` (`===`, `###`, `──`) is a SECTION heading
  whose title matches one feature's `css` regex in `tools/split-by-feature/feature-map.json` (`Running detail:` for runs/*,
  `Statistics view`), else use a plain `/* … */` (rules join the previous section). Check: `splitCss(readStyleCss(),
  loadMap(root)).problems` (`tools/split-by-feature/css.mjs`, `plan.mjs`).

## `[hidden]`, grids and part order
- The first part (`shell/self-hosted.css:4`) hides every `[hidden]:not([hidden="until-found"])` with `!important` (pinned by
  `ui-functional-css`): per-class `[hidden]` twins are dead CSS (team notes `ask-ui-hidden-pins`, `ask-panel-card-traps` stale
  here). jsdom loads no style.css: only the attribute is observable.
- Grid items toggled with `hidden` need explicit `grid-column` (auto-placement shifts); narrow `@container` switch to flex, wide
  rules above the block.
- `chat/chat-home.css` (parts :144) loads before `design/design.css` (:166): a two-class home rule loses to a two-class design
  rule; add a class.
- **Moving rules into a new part** placed BEFORE the source reverses their order against kept rules that sat above. Proof:
  flatten `readStyleCss()` of checkpoint and tree into top-level rules (keep `@media` heads), compare sorted, then check each
  flipped pair for equal specificity + shared property + rightmost class (css-what). Test rows reading the old part must
  read new + old in parts order (`git grep -l <part>.css -- test`).

## Chat parts (`chat-widgets.css`, `chat-run-cards.css`, …)
- `ui-chat-home-style` cuts from the `/* ===== Chat P6: home ===== */` banner to END of the sheet, so every later part is under
  its bans: no hex, `rgb(`/`hsl(`, white/black, `border-left` (one exemption: the run group's elbow). `widgets-css` bans
  `border-left` too. A banned declaration was the only red of a 31k full suite: `git grep -n "css.slice(css.indexOf" test/`
  and run those files.
- No `transparent` in `chat-run-cards.css`; `box-shadow` only `var(--shadow-widget)` on `.chat-widget`/`.chat-run-card` (the
  test counts exactly two rules); corners are radius tokens (`50%` on ROUND only); colours tokens only, every `--cwg-*`
  `light-dark(#XXXXXX,#XXXXXX)`; accent family only on chat prefixes.
- A connector line + border dots fits: line = card `::before` (1px background box), dots = `.chat-widget > .chat-widget-head`
  `::before`/`::after` (5px, `--r-pill`; head has no `position`, so they place on the card), `pointer-events:none` on all,
  offsets from the PADDING box (x=31 is `left:30px`).
