---
name: tool-main-check-realpath
description: Writing or reviewing a tools/*.mjs CLI's "run main when executed" line, or dry-running a workflow script through a symlinked checkout.
paths: tools/**
updated: 2026-12-15T04:21:11.905Z
author: Denislav Prinov
---

**A `tools/*.mjs` main check without realpath silently does nothing through a symlink.**
`if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();` never matches when the script
is launched by a symlinked path (a scratch dir with `tools` linked to the worktree, `/tmp` -> `/private/tmp` on macOS):
node resolves the ESM main to its real path, so `import.meta.url` is the realpath and argv[1] is not. The process exits
0 with no output and no work done. That cost a cycle on 2026-12-15: a dry run of the release `publish-server` script
over a linked checkout "published" nothing, with no error.
- Write it as `tools/check-pack.mjs` does: `pathToFileURL(realpathSync(process.argv[1])).href`.
- Several older tools (`tools/sync-cargo-version.mjs`, `tools/docker-build.mjs`) still use the plain form. A test that
  spawns them from a `git clone` works; one that spawns them through a link exits 0 without running.
- When a dry run of a CLI prints nothing, suspect this check before the script's logic.
