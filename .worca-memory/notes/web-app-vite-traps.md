---
name: web-app-vite-traps
description: Touching or planning on web/ (Vite + React, legacy bridge), the served index document, style URL rewrites, vitest, or extension/ TypeScript
paths: web/**, extension/**, tools/build-extension.mjs, src/core/read-index-html.mjs, src/core/index-html.mjs, ui/public/react-host.mjs, ui/public/parts.json, test/web-build.test.mjs, test/web-app-wiring.test.mjs, test/web-pages-manifest.test.mjs, test/helpers/web-app-boot.mjs, test/ui-index-theme.test.mjs, rewrite/tools/build-wasm.mjs, crates/worca-wasm/**
updated: 2026-12-19T13:09:43.156Z
author: Denislav Prinov
---

**`dev` has no `web/` tree** (2026-12-18, `1d5a04c63`), and no ref has `web/vitest.config.ts` or `npm run test:web`,
though the team note `shrinkwrap-tracked-dev-deps` describes them (a research lane repeated it). The only `web/` found is
the Vite skeleton on `worca-cc/foundation-and-side-by-side-running-2cfd40e8` (3f21a02f5): vitest in devDependencies, no
config, no test. The `web/` files, tests and commands below apply only to a tree that has them: check first.

## Index document and pins
- **`readIndexHtml()` is the document every jsdom test boots.** Never make it prefer `web/dist/index.html`: keep the
  legacy assembly while `ui/public` exists and serve the React document through a separate reader that `sendIndex`
  (`ui/server.mjs`) picks.
- `test/web-build.test.mjs` pins the `server.proxy` keys (`/api, /src/shared, /style.css, /vendor, /ws`), the
  `rollupOptions.input` keys (`['boot']`), exact web devDependency versions and `web/dist/` in `files`.
- `test/ui-index-theme.test.mjs` allows only `data-level`, `data-flags`, `data-git` after `data-theme` on `<html>`, and
  every `<script>` needs `src="/…"` and an empty body.
- WS handlers in app.js call page loaders gated on `currentView()` (`loadStatsView`, `loadTeamMetricsView`,
  `loadTeamPolicyView`) and `showView` has ~20 hash-less callers: a React page takeover guards them too.

## Vite facts (8.4.x, plugin-react 6.3.1, react-dom 19.3.1)
- Root is the repo root: `web/index.html` builds to `web/dist/web/index.html` (rename in `generateBundle`); a
  plugin-emitted asset is keyed in the manifest by `originalFileNames[0]`, else `_<basename>`; lazy-chunk CSS is
  injected as `<link>`, the entry's `css[]` must be linked by the server; `createRoot(el).render()` empties `el`.
- TypeScript 7 has no `baseUrl` (TS5102; `paths` are tsconfig-relative). Node strip-only mode refuses `enum`, parameter
  properties, runtime namespaces, aliases, extensionless paths and `.tsx`.
- **A `?url` asset under 4 KB is inlined as `data:` in the build and the shell CSP refuses a worker/worklet from it**;
  vitest and dev never inline. Use `?url&no-inline`, pin with a source scan (`test/web-vendor.test.mjs`), prove with a
  scratch `build()` and a grep for `data:`.
- Emitted names are hashed, so a library appending names to a FOLDER fails: onnxruntime `env.wasm.wasmPaths` takes
  `{ mjs, wasm }` (vad-web 0.0.31 overwrites it: set it in `ortConfig`); vad-web `baseAssetPath` takes `<asset url>#`
  (`web/src/vendor/voice.ts`).
- Stylesheet parts spell URLs quoted (`url('/fonts/…')`) AND unquoted (`url(/assets/…)`): match
  `/url\((['"]?)\/(fonts|assets)\//g` (`web/vite/parts-css.ts`). A byte-for-byte test builds its expected text
  independently of the function under test.

## Bridge tests
- **Wiring rows skip in a run worktree** (no `web/dist`; they fail only with `CI`). Run them in a scratch tar copy
  (recipe in [[worca-run-suite-known-reds]]) where `web/src/boot.tsx` calls `installWorcaWeb(PAGES)`: `npm run build:web`,
  then `node tools/test.mjs test/web-app-wiring.test.mjs`.
- The boot helper uses a synchronous `require()` because `useSharedApp`'s `setup` is not awaited. `app.go(hash)` routes
  TWICE: a "show called once" row routes with `window.__np.showView(name, param)`.
- **A dev server from `web/vite.config.ts` proxies every non-`/web/` path to `127.0.0.1:4317`, the person's LIVE worca.**
  Request only `/web/...`, pass `server: { port: 0, hmr: false, ws: false, watch: null }`, strip the served
  `//# sourceMappingURL=` line before comparing text.
- **A literal import of `web/src/pages/index.ts` (or `contract.ts`) from a node test or Node-loaded `.ts` reds
  `test/web-toolchain.test.mjs`**: load it by computed URL (`await import(pathToFileURL(join(root, …)).href)`), as
  `web/vite/pages-manifest.ts` does.

## Vitest (`npm run test:web`)
- `web/test/setup.ts` doesn't set `IS_REACT_ACT_ENVIRONMENT` (`act()` logs to `console.error`): set it in the test. The
  bridge renders in `StrictMode`: count mounts by DOM node identity.
- A throwaway `.test.tsx` out of tree: scratch config `mergeConfig(base, { test: { include: ['<scratch>/*.test.tsx'],
  setupFiles: ['<worktree>/web/test/setup.ts'] }, server: { fs: { allow: [<worktree>, <scratch>] } } })` importing
  `<worktree>/web/vitest.config.ts`, the worktree's `node_modules` symlinked into scratch, then
  `npx vitest run --config <scratch>/cfg.ts --root <worktree> --dir <scratch>`.
- **Under jsdom, `new URL(rel, import.meta.url)` is `http://localhost:3000/@fs/…`**, so `readFileSync` of it throws
  "The URL must be of scheme file". Use `join(dirname(fileURLToPath(import.meta.url)), rel)` instead.
- **macOS disks ignore case:** with `toasts.ts` and `Toasts.tsx` in one folder, an extensionless `./Toasts` loads
  `toasts.ts`, which gives "Element type is invalid". Import the component as `./Toasts.tsx`.
- **Inside a portal, React's `stopPropagation` stops the native event before the document's bubble listeners**, so a
  document Escape stack never sees the key. Mark the key as handled with `preventDefault` and check `defaultPrevented`.
- An extensionless `./vite/x` import in `vite.config.ts` warns under the native config loader: write `./vite/x.ts`.

## The wasm rules package (`web/src/wasm/rules.ts`, crates/worca-wasm)
- `web/src/wasm/pkg/` is gitignored and exists only after `npm run build:wasm`. `rules.ts` imports `./pkg/worca_wasm.js`,
  so a `tsc` run before the build fails with TS2307. `typecheck:web` builds nothing first.
- In jsdom, `initRules()` with no argument makes wasm-bindgen fetch the `?url&no-inline` path, and that fails. Pass the
  bytes: `initRules(readFileSync(new URL('../src/wasm/pkg/worca_wasm_bg.wasm', import.meta.url)))`. It is idempotent.
- The workspace `[profile.release] strip = true` drops the `target_features` section wasm-bindgen reads (it warns).
  `build-wasm.mjs` builds with `CARGO_PROFILE_RELEASE_STRIP=debuginfo` and passes `--remove-name-section
  --remove-producers-section`, which gives the same 210 KB. Keep both.
- To check the package without Vitest: `initSync({ module: readFileSync(<pkg>/worca_wasm_bg.wasm) })` in plain node,
  then call the exports with a JSON argument list (`'[...]'`); each answers `{"ok":…}` or `{"err":…}`.

## extension/ TypeScript
- **esbuild reads `extension/tsconfig.json`**: `"strict": true` puts `"use strict";` atop the IIFE bundles (TS 7 refuses
  `alwaysStrict: false`). That and path comments are the only diffs a pure typing pass may make: build with `buildOne`
  (`tools/build-extension.mjs`: chrome, edge, firefox, `{ test: true }`, `{ demo: true }`, `env: {}`) from a
  `git archive <checkpoint>` copy and from the tree, then `diff -r`. Use `x!`, `as T` or a cast of the result; `!!b`,
  `(x ?? 0)` or a new `| undefined` initialiser change the emit.
- Under `allowJs` a JS option default `= null` / `= []` types as `null` / `never[]`: cast at the call site or `Omit<…>`.
- `@types/chrome` already declares `var browser`: add Firefox-only members by merging `declare namespace chrome {…}`.
  Class fields need `declare kind: string;` (a plain one becomes a real ES2022 field).
