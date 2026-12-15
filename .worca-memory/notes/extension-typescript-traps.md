---
name: extension-typescript-traps
description: Traps when typing or building extension/src (TypeScript, strict tsc, esbuild bundles) and the proof that a typing change leaves the bundles alone.
paths: extension/**, tools/build-extension.mjs
updated: 2026-12-15T12:55:34.861Z
author: Denislav Prinov
---
Seen moving the browser extension from `.mjs` to strict `.ts` (2026-12-15, checkpoint `3f21a02f5`).

**esbuild reads `extension/tsconfig.json`.** With `"strict": true` there, esbuild puts `"use strict";` at the top of
every IIFE bundle (`background.js`, `content.js`); `sidebar.js` is ESM and was strict already. TypeScript 7 refuses
`"alwaysStrict": false` (TS5108, "has been removed"), so a strict tsconfig always brings the directive. The sources
are ES modules (strict by definition) and node:test runs them as such, so this is the only bundle change a pure
typing pass can make.

**Prove "no behaviour change" by diffing the bundles, not by reading the diff.** Build with `buildOne` from
`tools/build-extension.mjs` (chrome, edge, firefox, plus `{ test: true }` and `{ demo: true }`, `env: {}`) once from a
`git archive <checkpoint>` copy (node_modules linked) and once from the tree, then `diff -r`. Only the
`// extension/src/x.ts` path comments and `"use strict"` may differ. The diff caught 4 rewrites that looked harmless
(`b && x` → `!!b && x` inside a type-guard filter, `ctx > 0` → `(ctx ?? 0) > 0`, `let t = 0` → `let t: … | undefined`).
Use `x!`, `as T` or a cast of the result instead: they leave the emitted code unchanged.

**JS imports type badly under `allowJs`.** In `ui/public/*.mjs`, a destructured option default `= null` or `= []` reads
as `null` or `never[]`, so passing a string is an error (`pickerGroups`, `checkAttachment`, `chatEngineOf`'s
`serverEngine = null`). ask-model's `thread()` reads as its initial all-null object. Cast at the call site
(`as Parameters<typeof fn>[1]`) or override the type (`Omit<ReturnType<…>, 'thread'> & { thread(): ThreadInfo }`)
until those modules become TypeScript.

**`@types/chrome` already declares `var browser: typeof chrome`.** Do not redeclare it; add Firefox-only members by
merging `declare namespace chrome { const sidebarAction: … | undefined }` in a script `.d.ts`.

**Use `declare` for class fields.** A plain `kind: string;` becomes a real class field under ES2022 semantics.
`declare kind: string;` is erased (erasableSyntaxOnly allows it).
