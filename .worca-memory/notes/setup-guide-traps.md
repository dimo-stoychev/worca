---
name: setup-guide-traps
description: Planning, building or reviewing the setup guide (ui/public/setup-assistant/**, /api/setup/detect, its CDP proof): traps that read differently from how they beha
paths: ui/public/setup-assistant/**, ui/public/setup-assistant.mjs, src/core/setup/**, tools/verify-setup-guide-cdp.mjs, tools/button-audit.mjs, test/ui-setup-*.test.mjs
updated: 2026-12-13T09:17:08.150Z
author: Denislav Prinov
---

Checked at `bab6a1a58` (2026-12-13, refine of the "New setup guide" plan). Each one was wrong in a reviewed plan.

- **`--field-line` is transparent in the light theme** (`ui/public/shell/self-hosted.css:41`,
  `light-dark(rgba(0,0,0,0),#3A3A3A)`). A mockup's control line `#E3E3E0` is `--line-2` (`:64`); `--line` is `#ECECEA`.
  A tile bordered with `--field-line` has no border in light mode, and jsdom cannot see it.
- **Old step ids:** in `ui/public/setup-assistant.mjs` `'models'` is the ROLE picks and `'access'` the providers. A
  rename that makes `'models'` the provider step silently moves the old test file's 12 `goTo('models')` calls.
- **Only the handle's `goTo('access')` turns Copilot on** (`focusStep`, `:513-517`); the inner `goTo` (`:511`) never
  changes an answer. `access.claude` backs the "Claude Code sign-in" switch and is never sent to the server.
- **`skip` puts a whole answer group back** (`:1176-1182`). Splitting the `work` group over two steps (run harness vs
  preferences) needs per-step key lists for Skip step, Use saved values and the Review Team mark.
- **`_testing.setSetupProbes` replaces the WHOLE probe object** (`ui/routes/setup-assistant/setup.mjs:19`). A key left
  out throws inside `detectSetup` and its row becomes warn "Couldn't check this.": a proof must set every key of
  `defaultProbes()`. `fresh` (the guide opening by itself on `#new` or `#chat`) needs no project, no run and
  `welcomeSeen` unset: a proof that registers a project or POSTs `/api/onboarding` never sees it.
- **`ENGINE_SETUP` has no `cursor` entry** (seven engines; `ROLE_HARNESSES` has eight): read it through
  `engineSetup(name)?.…`. `guardModal` takes `close`, not `onClose`. `copyButton` only builds the button
  (`copyFromButton` copies). `collectImagesRow` reads its own row markup and cannot be reused elsewhere.
- **`renderRolesSection`'s only caller in the app is the old setup dialog** (`:972`); Settings does not use it.
- **A proof that calls `auditButtons` on a new dialog fails on every non-`.btn` button** until each hook is in
  `BUTTON_SPEC.controls` (and `STRAY_SPEC.allow`), and on every `.btn` label over three words ("Sign in with GitHub",
  "Share as team setup") until it is in the decided list at `tools/button-audit.mjs:84`. No proof opened the old
  dialog, so its labels were never audited.
- **The design bundle's boards hold no text:** each is a `<dc-import name="Main" preset="…">`; all copy sits in one
  shared template and logic file inside the bundle (unpack it and grep that file for a card's words).
