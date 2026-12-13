---
name: setup-guide-step-painters
description: Traps when writing a setup guide step painter (ui/public/setup-assistant/step-*.mjs) over the guide.mjs shell
paths: ui/public/setup-assistant/**, test/ui-setup-guide*.test.mjs
updated: 2026-12-13T11:01:24.686Z
author: Denislav Prinov
---

Learned building the Network step (2026-12-13). Holds for every `paint<Step>(ctx)` module.

**Borrowed classes can carry no rules in the dialog.** Today's wizard put `np-results` on its Test list, but
`network-proxy/proxy-settings.css` scopes that class to `#network-proxy-settings-card`. In the guide the list rendered
bulleted and uncoloured; every jsdom test stayed green. Before reusing a class from another surface, grep its rule in
the parts (`grep -rn "<class>" ui/public --include=*.css`): a rule with an id or parent prefix does nothing here. Give
the guide its own `.setup-card .sg-…` rule instead.

**Typing must not repaint the step.** `ctx.edit(mutate)` repaints the body, which rebuilds every input. The shell's
`focusKey` puts focus back, but in a browser the caret and selection are lost on each key. Text inputs call
`ctx.edit(mutate, { untest: true, repaint: false })` (the foot still repaints, so the gate and the second button
follow). Use a full repaint only for picks that change the markup (a seg, a select that shows other fields).

**Old-row ports gated on a later step.** The old dialog's rows often finish on Preferences, Review or Applying. Those
painters land in later tasks, but the shell's flows work without them. Assert the shell's facts instead:
- `h.step()`, the foot's labels, the gate's status line;
- the apply body from `h.applies()`, or `buildApplyBody(h.state().saved, h.state().answers)`.
Never type into a later step's field: `h.type` asserts the field exists.

**A quick Chrome look without a server.** Render states with `test/helpers/setup-guide-rig.mjs` in a node script. Copy
each input's `.value` into its `value` attribute, since outerHTML leaves values out. Write the `#setup-modal`
outerHTML beside `readStyleCss()` output and shoot it with
`"Google Chrome" --headless=new --virtual-time-budget=3000 --window-size=1000,1400 --screenshot=… file://…`.
Seven states took about 20 s.
