---
name: defrag-team-memory-facts
description: Read before changing the memory defragmenter, its brief or docs about how a defragment affects team memory or always-on size.
paths: src/core/memory-store.mjs, src/core/memory-team.mjs, src/core/run-harness.mjs, agents/worca-cc-memory-defragmenter.md, docs/memory.md
updated: 2026-12-20T22:02:02.653Z
author: Bulibas
---
Checked 2026-12-21 at `130b7e788`. A defrag change claimed team behaviour that the code does not have.

**A defragment run shares NOTHING with the team (D15).**
- `run-harness.mjs` skips `_queueTeamMemory` when `this.memoryScope` is set. This is pinned by `test/orchestrator-team-memory.test.mjs` "a defragment run shares nothing".
- So an emptied (merged-away) project note is never removed from the team.
- Its team copy is also no longer shadowed: `teamMountNotes` shadows team notes only by local names and queued intents. It then loads again as an always-on team note.
- Any prompt or doc line saying "a note you empty leaves the team too" is false unless that path is changed.

**`teamNoteText` drops `roles`.** It renders only name, description, paths and updated (+ author). A project note's `roles` therefore never scopes its team copy. `paths` does carry over.

**Health is per scope.** `memoryHealth` and the Memory page badge judge each scope alone. A cross-scope total that is only in the defragment brief never makes a scope "due".
