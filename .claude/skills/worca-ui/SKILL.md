---
name: worca-ui
description: Use before you add or change anything under ui/public — a screen, a dialog, a button, a field, a chip, a card, a stylesheet or the markup that builds them — and when a test or CI says "New look on a library component in feature CSS". Covers the rule that feature CSS places a library component and never changes how it looks, which library class to use for what, how to add a variant, and how to run the checks.
---

# Worca UI: use the library, place it, never repaint it

`docs/design-system.md` is the one reference for how Worca looks. Read the section of the component you touch, and
"The rule (checked)" at its top, before you write CSS.

## The rule

**Feature CSS may place a library component; it may not change how it looks.** A stylesheet outside
`design-system/` and `shell/self-hosted.css` may set where a button, field, chip or card sits (margin, flex, grid,
`min-width`, position, a layout `display`). It may not set its height, padding, corner, colour, background, border,
font or shadow, and it may not redefine `--r-*` or `--h-*`. If the library has no look for what you need, add it to the
library (below) — do not paint it in the feature.

CI fails a new violation (`test/ui-library-look.test.mjs`). Old ones sit on a list that only shrinks; never add to it
and never regenerate it to get green.

## Use this for that

| You need | Use | Not |
|---|---|---|
| An action | `.btn` + one size (`.btn-sm`, `.btn-lg`) + one variant (`.btn-primary`, `.btn-quiet`, `.btn-danger`); `.btn-icon` for a square | a `<button>` with your own height, colour or corner |
| A 40px round action | `.btn.btn-pill`; no size beside it | `border-radius: 999px` on a feature class |
| A grey or accent action beside a chat | `.btn-soft` / `.btn-accent` (with `.btn-primary` for the main one) | `background` / `color` on your own class |
| Text, number, select | the native `<input>`, `<select>`, `<textarea>`; `.input-sm` / `.select-sm` for 28px | your own `height` or `padding` |
| A text button | `.link-btn` (+ `.link-btn-ink`, `-sm`, `-tall`, `-line`) | `font` or `color` on a bare `.link-btn` |
| A pressed/unpressed filter | `.filter-chip` (+ `.filter-chip-pill` for 40px, `.filter-chip-round` for a day) | a local `.x-chip` |
| A time, a calendar day | `.time-pill`, `.day-cell` | a local pill or cell |
| A hint that warns as a box | `.hint-box` | an amber box of your own |
| A bigger text area, a stronger input | `.textarea-lg`, `.input-strong` / `.select-strong` | `height` or `font-weight` on a field |
| A status or label chip | `.badge` + a tone (`green`, `red`, `amber`, …) | a local `.x-badge` or `.x-pill` |
| An on/off | `.switch`; a checkbox or radio is native | a custom toggle |
| One of a few | `.seg` (segmented control), `.tabs` | buttons you restyle |
| A box on a page | `.card` (+ `.card-head`) | your own border, radius and shadow |
| A dialog | `.dlg` with `.dlg-head`, `.dlg-body`, `.dlg-foot` in a `.viewer-modal` | a new modal frame |
| A menu | `.menu` with `.menu-item` | your own popover rows |
| A result line | a toast (`.toast` + a tone) | an inline banner |

Sizes are 28, 32 and 40px; the corner is `--r-sm` (6px) for controls. The full tables are in the guide. A name that ends
in `btn`, `button`, `badge`, `pill` or `chip`, or a class on a `<button>` or `<select>`, is read as a control and
checked: give it the library class and keep only placement in your CSS.

## Add a variant (a look the library lacks)

One change, in this order:
1. **CSS** in `ui/public/design-system/` (the component's own file), written as a modifier of the component, with its
   hover, focus and disabled states.
2. **Registry**: add the class to the component's `variants`, `sizes`, `shapes` or `tones` in `tools/kit/registry.mjs`.
   The look checks read it; a class missing there counts as local.
3. **Guide**: say what it is and when to use it in the component's section of `docs/design-system.md`.
4. **Test**: a case in the component's test (for a button, `test/button-audit.test.mjs`), plus the guide check that pins
   the numbers (`test/ui-design-language.test.mjs`).
Then use the class in the markup and delete the feature CSS that painted it by hand.

## Run the checks

Run only the files that cover what you changed, each named (never the whole suite, never a glob):
```
node --test test/ui-library-look.test.mjs
node --test test/ui-design-language.test.mjs
node --test test/button-audit.test.mjs
```
- `npm run ui:debt` prints the offender counts per feature. `npm run ui:debt -- --prune` drops list entries whose code is
  gone and lowers the feature's ceiling in `start-counts.json` to what is left (a stale entry fails the test, so a cleanup
  removes its own lines). `-- --move <old.css> <new.css>` follows a
  moved stylesheet.
- `npm run verify:styles -- --base <git ref>` compares every computed style of the main pages against another commit:
  the proof that a library change did not move a look.
- `npm run verify:theme` checks contrast in light and dark.

## Know the misses

The check does not see a link drawn as a button without a corner, styling by id alone, class names built at run time
from parts, a colour computed in script, CSS inside JS, or an inherited look. Review these by eye. It does see a
`[class~="btn"]` selector, a class held in a constant, a fixed colour in an inline style, a focus ring of your own (a
focus ring is a look: use the component's), and a changed value on a listed rule.
