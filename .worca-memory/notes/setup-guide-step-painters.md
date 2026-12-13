---
name: setup-guide-step-painters
description: Traps when writing a setup guide step painter (ui/public/setup-assistant/step-*.mjs) over the guide.mjs shell
paths: ui/public/setup-assistant/**, test/ui-setup-guide*.test.mjs
updated: 2026-12-13T11:43:01.967Z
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

**Repeated buttons need a `data-value`, or a click moves the focus to the first one** (Harness step). The shell finds
the focused control again after every repaint by `focusKey` (`guide.mjs`): the tag, its `sg-` classes and
`dataset.value || dataset.step`. Tiles, chips, seg buttons and per-card "Check again" all share their classes. Without
a distinct `data-value`, clicking the second tile refocuses the FIRST. Set `b.dataset.value = <id>` beside any
`data-harness`/`data-level` hook, and pin it with a row that focuses a NON-first item, clicks it, then asserts
`doc.activeElement`. A first-item row stays green with the value deleted.

**The CSS row reads every line holding `.sg-`.** `test/ui-setup-guide.test.mjs` "CSS: 920 px card…" requires each
`setup-wizard.css` line that contains `.sg-` and does not start with `/*` to start with `.setup-card`/`.setup-modal`.
A comment's CONTINUATION line naming a class (`   the cards (.sg-look-card) …`) fails it. Name classes only on a
comment's first line.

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

**Rows that open the shared model menu** (`openModelPicker`, Roles step, 2026-12-13). The menu is appended to `<body>`,
outside `#setup-modal`: read it as `h.doc.querySelector('.mdl-pick-pop')`. Its names are `modelName`, which strips
" (Copilot)" (`CONNECTION_SUFFIX_RE`); a sub-group head (`.ask-pop-subgroup`) shows only when the pane holds 2+ sources.
All but the first model of a family (pending Copilot rows are all family "other") sit behind `.ask-more-models`, where
there is no head. A row looking for "X (Copilot)" in the main pane finds nothing: walk both panes
(`allRows` in `test/ui-setup-guide-roles.test.mjs`). `copilot-flow.mjs` `loadModels()` repaints only on Models: a
painter on another step awaits it and repaints itself, or its menus keep the catalog without the Copilot rows.
