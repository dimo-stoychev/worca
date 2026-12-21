---
name: folding-duplicate-css-rules
description: Before moving, folding or deleting CSS rules: a fold can restyle a third selector with every test green; how to prove a dead-class cut took only dead rules
paths: ui/public/**/*.css, ui/public/parts.json
updated: 2026-12-21T19:14:50.484Z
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

**Deleting dead classes** (2026-12-21, about 100 rules). No test sees a wrong cut or a missed one.
- Search whole names, `(?<![\w-])name(?![\w-])`, outside CSS, then names built from a prefix (`` `rc-${ ``, `'rc-' +`).
  An assertion that a class is absent is no user. An `id` or a page name with the same text is none either (`#sync-row`).
- Search the CSS again after the cut. A dead class also sits in comma groups far away, mostly in `prefers-reduced-motion`
  and `[hidden]` lists (`.sync-btn.busy svg,.sync-check-now.busy svg`): cut that half only.
- Proof: `cssRules(readStyleCss())` (`test/helpers/css-rules.mjs`) before and after, compared as lists: the missing rules are
  exactly the planned ones and the rest keep their order. The same script finds custom properties and `@keyframes` that lost
  their last reader.
- A token can have its only reader in a test (`test/ui-theme-tokens.test.mjs` pairs, `ui-shared-controls`): grep `test/` for it.
- `test/fixtures/contrast-baseline-light.json` is kept sorted; edit it by hand, never `--write-baseline`.
