---
name: nested-node-test-silent
description: Read before a test spawns `node --test` (e.g. to prove a moved or generated module imports) and asserts on its output.
paths: test/**
updated: 2026-12-15T12:46:32.795Z
author: Denislav Prinov
---
**A `node --test` child of a test prints nothing on stdout.** The parent test process sets `NODE_TEST_CONTEXT`, and a
child that inherits it reports to the parent over its own channel: `spawnSync(process.execPath, ['--test', f])` exits 0
with `stdout === ''`, even with `--test-reporter=spec`. A row that asserts `/ℹ pass 1/` on it is red for no reason. Setting
the variable to `''` is not enough. Delete the key from the child's env (`const env = { ...process.env }; delete
env.NODE_TEST_CONTEXT;`), as `test/cli-proxy.test.mjs:192` and `test/migration-move-shared-ts.test.mjs` (`childEnv`) do.
Assert the exit status as well as the output.
