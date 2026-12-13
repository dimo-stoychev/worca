---
name: setup-guide-traps
description: Planning, building or reviewing the setup guide (ui/public/setup-assistant/**, /api/setup/detect, its CDP proof): traps that read differently from how they beha
paths: ui/public/setup-assistant/**, ui/public/setup-assistant.mjs, src/core/setup/**, tools/verify-setup-guide-cdp.mjs, tools/button-audit.mjs, test/ui-setup-*.test.mjs
updated: 2026-12-13T13:51:35.383Z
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
- **The Skip / "Use saved values" baseline has no detect answer** (`initialAnswers({ saved, entry: 'rerun' })`, `:1176`).
  Any answer derived from the machine check (a default harness pick) then differs on an untouched dialog. The second
  button's "differs" is the step's `diffRows` row (`:1165`, what the apply body would send), not a compare of answers.
- **`answers.models.modelRoles` always holds Claude Code and Codex roles** (#1450 defaults, filled AFTER the team fill,
  `:113-124`). "A harness with a saved role" must read `saved.settings.modelRoles`; "without the team" a role is Worca's
  default, not a blank, so a team Undo / redo built as "fill the blanks" never brings a team role back.
- **`access.importModels` is REPLACED by the Roles step** (`syncImports`, `:946-949`) and emptied by a skip (`:1181`). A
  second writer (a checklist on another step) needs its own list plus one sync. The server takes 1 to 200 ids per list.
- **`finishSetup` (the app's dep) is what marks Setup finished**; it runs at the job's end (`showReady`), and a close
  while it is out reports `finishing`. A new stop between the job's end and Ready must not delay it.
- **An apply of settings alone has no job step** (steps are network, imports, sign-in, vault, role tests), so Applying
  flashes straight to Ready. A proof that must see its rows holds a role test with `_testing.setSetupDeps({ testModel })`.
  Finish on a first start saves `welcomeSeen`: the first-start dialog opens once per home, so check a second width by
  resizing the viewport in place, never by a second walk.
- **`copyButton` with a `label` is a `.btn` whose text is the command**: a four-word install command fails the audit's
  long-label rule (one anchored regex at `tools/button-audit.mjs:84`, not a list). `renderResults` writes "{host}: OK
  ({ms} ms)" / "{host}: FAIL, {error}". A catalog row's `engine` is only the first of its `harnesses` (use `runsOn`); its
  source is `bridged`. `test/ui-secret-vault.test.mjs` calls `vaultChoiceSection` twice (:183 and :261).
- **The rig's `flush()` runs every queued timer whatever its delay** (`test/helpers/setup-guide-rig.mjs` `queue`). So a
  mutant that only changes a delay (the 9-minute pass repaint) stays green: pin a delay with `h.queue.map((t) => t.ms)`.
  A guard on a value the card does not draw yet (a Copilot list while a tenant sign-in is pending) needs `h.state()`.
- **An app boot that walks the guide must list Claude's built-ins in `/api/config` `models`** (`custom: false`). The
  Models gate stays shut on an empty catalog, and `.sg-primary:not([disabled])` walks stop there with no error
  (`test/ui-onboarding-shell.test.mjs` `boot({ catalog })`).
- **The design bundle's boards hold no text:** each is a `<dc-import name="Main" preset="…">`; all copy sits in one
  shared template and logic file inside the bundle (unpack it and grep that file for a card's words).

Found by the implementation reviews (2026-12-13, cycles 1 and 2) of `ui/public/setup-assistant/`; each stayed green in
every scoped test and the mutation sweeps, and each cycle-1 fix missed a sibling site of the same shape (cycle 2):
- **Only `navTo` and `focusStep` check `navLocked()`; `goTo` and the painters' `ctx.goTo` never do**, and `startApply`
  repaints only head and foot. So while the Apply POST is out, Ready's Try again (cycle 1) and Review's body `Change`
  buttons (cycle 2) stayed live: a step change mid-request, then the late 202's `attach` → `goTo('apply')`, or a 500
  landing on the wrong step. Any body button that moves the step must go through a locked door; pin with a HELD POST.
- **The server refuses an Apply whose role names a model the SAME body does not import** (400 `models.modelRoles`,
  "unknown model"). `syncImports` re-adds role-named ids for Copilot only, so every writer of `access.openai*` /
  `access.copilot` must keep them: the checklist's Clear (cycle 1), the card's Close `x.access[name] = false` and
  `resetStep('models')` restoring a base with the source off (cycle 2). "In use on Roles" is `r.fixed`, not the list.
- **Every Models gate whose control is drawn on Claude Code's tab only dead-ends when that tab is absent**: Copilot
  sign-in (cycle 1, fixed by `modelsTab` adding the tab), and still the GHE host, host move and "Enter the server
  address" gates (cycle 2: pick Claude+Codex, turn OpenAI on with no address, unpick Claude). A gate reason must name a
  control the step draws for the tabs it has, or the tab rule must add the tab whenever the gate can fire.
- **A browser reports a failed dynamic `import()` (404, 500, stale cache) as a `TypeError`**, the same as the
  "module not there yet" case the parallel-task scaffolding (`optionalModule`) treats as a stub; and `nextGate` passes on
  answers alone, so a stub step lets Continue and Apply through. Once every module exists, import the painters statically.
