---
name: sidebar-field-fill-invisible-dark
description: Read before giving a sidebar control a selected or filled look through a library class; --field equals --side-bg in dark mode.
paths: ui/public/shell/sidebar.css, ui/public/design-system/buttons-component.css
updated: 2026-12-21T09:44:37.165Z
author: Bulibas
---

In dark mode `--field` and `--side-bg` are both `#0D0D0D` (`ui/public/shell/self-hosted.css`), so a `--field` fill is
invisible in the sidebar. In light mode it is #F6F6F4 on #FAFAFA, which is barely visible. The sidebar's open-page look is
`--side-sel-bg` / `--side-sel-ink` (`.nav button.active`). Seen on 2026-12-21 (PR #2019 merge, review cycle 2): the quick
strip moved onto `btn btn-quiet` for dev's ui-library-look ratchet. Its selected state became
`.btn-quiet[aria-current="page"]{background-color:var(--field)}`, and the open page lost its fill in dark mode.

No test reads colours of a sidebar state: deleting that rule left every sidebar, library and registry test green. When a
sidebar control moves onto a library Button, check each state's fill token against `--side-bg` in BOTH `light-dark`
arms, and pin the selected rule with a CSS-text row.
