---
name: ui-library-look-button-class
description: Read before adding a button, or a class beside a library class, in ui/public JS or CSS: how test/ui-library-look.test.mjs turns an existing harmless rule into a
paths: ui/public/**/*.mjs, ui/public/**/*.css, test/ui-library-look.test.mjs
updated: 2026-12-21T12:07:29.639Z
author: Bulibas
---

Checked 2026-12-21 at dev `878a4e8fa` (#2029 library hardening), Try it rebase plan.

**One `<button>` turns a class into a control everywhere.** `markupIndex` (`tools/kit/look-rules.mjs`) reads any
call with a tag literal followed by a class string, and `CONTROL_TAGS` includes `button`. When the feature added
`make('button', 'ask-notice-link', …)`, dev's old rule `.ask-notice-link{color:…}` (`chat/ask-worca-live.css`) became a
NEW "control" look. Nothing in the CSS had changed, and the two `<a class="ask-notice-link">` siblings had always
passed. The `chat` ceiling (`test/fixtures/ui-debt/start-counts.json`) then failed by one.

- A debt entry cannot fix it. The ratchet fails a new entry, `addedSinceBase` fails any entry not on the base, and
  ceilings never rise.
- `'link-btn <hook>'` passes only when the hook has NO look rule. Beside a library class, any `color`, `border*` or
  `padding` rule is flagged `beside`. `'link-btn ask-notice-link'` therefore fails, while `'link-btn'` or a fresh
  rule-less hook passes.
- The same goes for `hint warn hint-box <hook>`: delete the hook's own look rule and keep the class as a rule-less
  hook. No test requires every class to have a CSS rule.
- `border-left` ≥ 2px is D16 (`test/ui-design-language.test.mjs`). It predates #2029. Replace it with
  `hint warn hint-box` (amber box), and never add a `blockquote` or `width:0` dodge.

**Simulate before editing:** import `collect()` from `test/ui-library-look.test.mjs`'s helpers on a scratch copy, or
just run `node tools/test.mjs test/ui-library-look.test.mjs test/ui-design-language.test.mjs`, which takes about 30 s.
In a plain clone the `addedSinceBase` row SKIPS, because the clone's `origin/dev` is the stale ref it copied. It runs
only where `origin/dev` is current.
