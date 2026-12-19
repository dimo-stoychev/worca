---
name: preview-shim-real-browser-rows
description: A preview-proxy browser test can pass without the shim, because the served-page pass rewrites markup inside inline scripts
paths: src/core/preview-proxy.mjs, test/preview-proxy.test.mjs
updated: 2026-12-19T01:36:31.882Z
author: Bulibas
---

`rewriteHtml` works on the whole page as text, inline `<script>` bodies included. A test page whose script does
`el.innerHTML = '<link href="/x.css">'` is served with the URL already prefixed and `crossorigin` already added, so a
real-Chrome row about the shim passes with the shim's hook removed.

Write the tag so only the shim sees it (`'<li'+'nk …'`), and check the row is red on the old source.
