---
name: preview-rewrite-tag-slices
description: Preview proxy HTML rewrites cut a tag at its first `>`, so only insertions are safe on a cut tag
paths: src/core/preview-proxy.mjs
updated: 2026-12-19T02:05:59.117Z
author: Bulibas
---

`withCrossorigin` and the shim's `hc` take a tag as `<name …` up to the FIRST `>`, even one inside a quoted value.
Inserting after the tag name (or a URL prefix) is safe on such a cut slice. Removing or replacing attribute text is not:
dropping an opening quote whose closing quote lies past the slice turns the value's text into live markup.

So any rewrite that removes characters must first see the attribute complete inside the slice (`crossoriginAttr`
returns null on an unclosed quote). Test with `crossorigin="use-credentials><script>…</script><p title="x">`.
