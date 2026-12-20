---
name: folding-duplicate-css-rules
description: Folding a class styled in two CSS part files into one rule can change the look of a third selector, with every test green. Read before moving or deleting a rule
paths: ui/public/**/*.css, ui/public/parts.json
updated: 2026-12-20T20:01:40.675Z
author: Denislav Prinov
---

`/style.css` is the parts of `ui/public/parts.json` joined in order, so at equal weight the later part wins.
`test/ui-css-collisions.test.mjs` compares the SAME selector across parts only.

**The trap:** moving the winning value from a late part to an early one hands the win to any OTHER selector of equal
weight in a part between them. Folding `.hint.warn` from `runs/smart-naming.css` into `shell/views.css` (2026-12-20) let
`.act-hint.warn` and `.ws-home-hint.warn` (both 0,2,0, on elements that also carry `.hint`) win with a lighter amber.
Nothing went red: jsdom loads no stylesheet.

- List the classes that sit on the same element (`git grep -n "hint [a-z-]*hint" -- ui/public`), then look for their own
  `.x.warn`-style rules in the parts between the old and the new place.
- The other direction too: deleting the later copy brings back rules it used to override. `.act-spin`'s forced-colours
  rule did nothing until the later duplicate went.
- Proof: one static page with the real class combinations, styled once with the checkpoint's parts and once with yours;
  compare `getComputedStyle` in headless Chrome, light and dark. A combination the app never draws is noise, so grep for it
  before calling it a regression.
