---
name: shrinkwrap-tracked-dev-deps
description: Read before adding or bumping any package.json dependency (devDependencies included) or before trusting "the repo tracks no lockfile".
updated: 2026-12-15T12:36:53.734Z
author: Denislav Prinov
---

**The repo tracks `npm-shrinkwrap.json` again** (checked 2026-12-15 at `3f21a02f5`; it is also in `package.json` `files`).
The team note [[run-worktree-needs-npm-ci]] ("since `4cf9cf079` the repo tracks NO `package-lock.json`") is stale on
this point.

- Every CI job installs with `npm ci`, which refuses a `package.json` the shrinkwrap does not match. A new or bumped
  **devDependency** breaks CI too, and nothing local catches it: `test/supply-chain.test.mjs` compares only
  `dependencies` with the lock, `src/core/preflight-deps.mjs` reads only `dependencies`, and a worktree installed with
  `npm install --no-package-lock` runs every test green.
- A task that edits `package.json` dependencies must also regenerate the lock: `npm install --package-lock-only
  --no-audit --no-fund`, then check `git diff --stat npm-shrinkwrap.json` lists only the new packages. If the
  shrinkwrap is outside a decomposed task's file list, name it in the task's `.reach.md`; CI stays red until it lands.
- Still install a run worktree with `npm install --no-audit --no-fund --no-package-lock` (it leaves the tracked
  shrinkwrap untouched); `npm ci` works too now, but fails the moment `package.json` changes.

**Vitest (`npm run test:web`, `web/vitest.config.ts`) checks out of tree:** to run a throwaway `.test.tsx` without adding
a file to the worktree, write a scratch config `mergeConfig(base, { test: { include: ['<scratch>/*.test.tsx'],
setupFiles: ['<worktree>/web/test/setup.ts'] }, server: { fs: { allow: [<worktree>, <scratch>] } } })` importing
`<worktree>/web/vitest.config.ts`, symlink the worktree's `node_modules` into the scratch folder (else `Cannot find
module 'vitest/config'`), and run `npx vitest run --config <scratch>/cfg.ts --root <worktree> --dir <scratch>`.
