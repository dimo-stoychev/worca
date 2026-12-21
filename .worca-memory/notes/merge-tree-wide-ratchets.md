---
name: merge-tree-wide-ratchets
description: Read when resolving or reviewing a merge of dev into a UI branch: dev's whole-tree CSS ratchets go red on the branch's own files.
updated: 2026-12-21T09:41:10.681Z
author: Bulibas
---

**A clean text merge can still fail dev's whole-tree CSS checks.** `test/ui-library-look.test.mjs` is the ratchet:
"no new look on a library component in feature CSS" plus the per-folder ceilings in `test/fixtures/ui-debt/*.json`.
It scans EVERY stylesheet, so a branch's CSS that dev never saw fails it.

Seen on PR #2019, 2026-12-21. `shell/sidebar.css` drew `.side-quick-btn` as its own button, which gave 13 offenders
("shell: 108 entries, ceiling 95"). Selecting tests by "files this branch changes", plus button-audit, design-language
and kit, never picks this test.

- In any merge of dev into a branch that touches `ui/public/**.css`, run `test/ui-library-look.test.mjs` too.
- Fix the CSS (library `.btn` classes, or a registry variant). Never add debt entries: the ceiling refuses a raise, and
  "lists only lose entries against the base branch" refuses hand-added entries once the base has `ui-debt/`.
