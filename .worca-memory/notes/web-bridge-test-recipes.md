---
name: web-bridge-test-recipes
description: Proving the legacy-shell ↔ React bridge (react-host.mjs, web/src/bridge, web-app-wiring rows) when the tree has no web/dist, and the Vite dev-server proxy trap.
paths: test/web-app-wiring.test.mjs, test/helpers/web-app-boot.mjs, ui/public/react-host.mjs, web/src/bridge/install.ts, web/vite.config.ts, web/vite/dev-preamble.ts, web/vite/pages-manifest.ts, web/src/pages/index.ts, test/web-pages-manifest.test.mjs
updated: 2026-12-15T13:23:03.964Z
author: Denislav Prinov
---
**The wiring rows skip in a run worktree** (no `web/dist`; `test/helpers/web-app-boot.mjs` skips without `CI`, fails
with it). Green-and-skipped proves nothing. Recipe that worked (2026-12-15, p2t1):
- `tar -c --exclude=./node_modules --exclude=./.git --exclude=./graphify-out --exclude=./.worca-cc-test . | tar -x -C <scratch>`,
  symlink `node_modules`, make sure `web/src/boot.tsx` calls `installWorcaWeb(PAGES)` there, `npm run build:web`
  (~0.1 s), then `node tools/test.mjs test/web-app-wiring.test.mjs` in the copy. Mutate app.js lines in the copy only.
- The helper loads the hashed boot file with a synchronous `require()` (require(esm)) inside `useSharedApp`'s
  `setup`: `setup` is not awaited, so an `await import()` there would land after app.js.
- `app.go(hash)` routes TWICE (hash write + dispatched `hashchange`): a "show called once" row must route with
  `window.__np.showView(name, param)`.

**A Vite dev server started from `web/vite.config.ts` proxies every non-`/web/` path to `http://127.0.0.1:4317`**
(the `'^/(?!web/).*'` catch-all): in a test or probe, a stray `fetch('/x')` reaches the person's LIVE worca. Request
only `/web/...` paths, and pass `server: { port: 0, hmr: false, ws: false, watch: null }`. A served module ends with a
`//# sourceMappingURL=` line: strip it before comparing text.

**Vitest:** `web/test/setup.ts` does not set `IS_REACT_ACT_ENVIRONMENT`, so `act()` logs "not configured to support
act" through `console.error` and breaks "console.error once" rows: set it at the top of the test file. The bridge
renders pages in `StrictMode`, which runs a first mount's effects twice: count mounts by DOM node identity.

**A literal import of `web/src/pages/index.ts` from a node test or a Node-loaded `.ts` reds `test/web-toolchain.test.mjs`**
(p3t1, 2026-12-15). Its alias-free scan follows every literal `../web/**.ts` a `test/*.test.mjs` imports, then their
relative `.ts` imports: `pages/index.ts` → `bridge/contract.ts` → `api/generated/frames.ts`, whose generated
`from './types'` has no extension, and index.ts's comment text `'./<page>/Page.tsx'` counts as a `.tsx` specifier.
Load it by a computed URL instead (`await import(pathToFileURL(join(root, 'web/src/pages/index.ts')).href)`), as
`web/vite/pages-manifest.ts` and its test do. The same applies to anything importing `contract.ts` from Node.
