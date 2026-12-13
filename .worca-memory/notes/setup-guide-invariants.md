---
name: setup-guide-invariants
description: Unstated rules of the setup guide's shell and painters (ui/public/setup-assistant); read before adding a guard, a provider action or a Models tab rule there.
paths: ui/public/setup-assistant/**, test/ui-setup-guide*.test.mjs
updated: 2026-12-13T14:15:51.151Z
author: Denislav Prinov
---

The setup guide build (2026-12-13) needed three review cycles because each fix guarded only the site the review named.
The second site was always a PAINTER action that bypassed the shell's rule. These rules hold for the whole guide:

- **Painters change step only through the ctx** (`ctx.goTo`, `ctx.flows.back`), and those check `navLocked()`. The body is
  NOT repainted when a request goes out (`startApply` repaints head and foot only), so a body button (Review's Change)
  stays live during the POST. A new lock (a busy flag) goes into `navLocked()`. Then the nav, the handle's `goTo` and
  every painter honour it. Pin it with a held POST and `dispatchEvent(new Event('click'))` on the old body button.
- **A model a role or Chat names is never dropped** (plan invariant). Any action that turns a provider off, resets
  Models, or trims an import list must keep `namedImports(answers, name, openaiModels)` (answers.mjs) and the
  provider's source switch. Otherwise the Apply names a model it does not import, and the server answers 400 "unknown
  model" on Roles. Sites so far: the checklist's Clear, `syncImports` at the 200 cap, the provider card's Close, and
  `resetStep('models')`.
  - **The guard must not read a transient view value** (cycle 3). An OpenAI-compatible pick is stored by its plain
    id; a role names it by the server's `catalogId`, known only from the Find models rows (`S.openaiModels`). A
    FAILED Find empties those rows (`guide.mjs` `findOpenaiModels`: `S.openaiModels = []` on any error) and a Find at
    another address replaces them, so `namedImports(…, S.openaiModels)` reads a role-named pick as free and Close,
    the panel ✕ and Clear come back. Keep a session-long id→catalogId map that nothing empties, and probe every
    "in use" guard after a failed Find, not only after a successful one.
- **`SETTINGS_CHANGED` (409) is an in-request compare, not a client revision.** `commitSetupPlan`
  (`src/core/setup/apply.mjs`) re-reads settings and compares with the `before` read of the SAME request; the body
  carries no revision. So "a second POST with the same stale body is refused the same way" is false: it is accepted
  and starts a job. A reload after that 409 must keep the guide busy (`S.applying`, or a term in `navLocked()`) until
  its late `goTo`.
- **One Models tab rule:** `modelsTab(answers, tab, ctx.tabOpts())`. The painter and the shell's title must pass the same
  options, or the title names another harness than the tab on screen. Every Models gate whose card is drawn on Claude
  Code's tab only (Copilot sign-in, GHE.com host, host move, OpenAI address) must be in `claudeCardBlocks`. Otherwise
  the gate blocks from off screen, and only Back or Skip step leaves.
- **Rig trap:** `h.goTo(id)` is the HANDLE's `goTo` (`focusStep`). For 'models' it switches Copilot on and sets
  `cpAsked`, so it is not plain navigation. Use `h.nav(id)` for that. `h.click` calls jsdom's `click()`, which skips
  disabled buttons. To prove that a handler refuses on its own, dispatch an `Event('click')`.
