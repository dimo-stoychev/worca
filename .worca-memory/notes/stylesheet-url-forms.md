---
name: stylesheet-url-forms
description: Read before writing any rewrite, grep or move of the /fonts/ or /assets/ URLs in the stylesheet parts (ui/public/**/*.css, web/vite/parts-css.ts).
paths: web/vite/parts-css.ts, ui/public/parts.json
updated: 2026-12-15T13:26:20.395Z
author: Denislav Prinov
---
The stylesheet parts spell their URLs in more than one way, and plans assume the quoted form. On 2026-12-15, the
assembly (`readStyleCss()`, 171 parts) held 6 `url('/fonts/…')` (quoted) and 8 `url(/assets/…)` (UNQUOTED: the
`worca-logo.svg` / `worca-favicon.svg` masks in `settings/away-screensaver.css` and `shell/collapsible-sidebar.css`),
plus 22 `url("data:…")`. A plan's literal `url('/assets/` rewrite matched none of the 8, and nothing failed.

- Match the prefix after `url(` with an optional quote: `/url\((['"]?)\/(fonts|assets)\//g`
  (`rewriteUrls`, `web/vite/parts-css.ts`). Count the forms first with a node one-liner over `readStyleCss()`.
- A byte-for-byte test must build its expected text independently (replace each of the six literal forms), never with
  the function under test. A length check (+4 bytes per rewrite) proves no other byte moved.
